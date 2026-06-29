import crypto from 'crypto';
import configs from './configLoader';

// Cache for identity ID token to avoid fetching on every prediction
let tokenCache: { token: string; expiresAt: number } | null = null;

/**
 * Signs a JWT assertion for the Google OAuth 2.0 token endpoint to request an OIDC ID token.
 */
function signJwtForIdToken(serviceAccount: any, targetAudience: string): string {
  const header = {
    alg: 'RS256',
    typ: 'JWT',
    kid: serviceAccount.private_key_id
  };

  const now = Math.floor(Date.now() / 1000);
  const payload = {
    iss: serviceAccount.client_email,
    sub: serviceAccount.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    target_audience: targetAudience,
    iat: now,
    exp: now + 3600 // 1 hour expiration
  };

  const base64Header = Buffer.from(JSON.stringify(header)).toString('base64url');
  const base64Payload = Buffer.from(JSON.stringify(payload)).toString('base64url');

  const sign = crypto.createSign('RSA-SHA256');
  sign.update(`${base64Header}.${base64Payload}`);
  const signature = sign.sign(serviceAccount.private_key, 'base64url');

  return `${base64Header}.${base64Payload}.${signature}`;
}

/**
 * Obtains a raw ID token from the GCP Metadata Server when running on Cloud Run.
 */
async function getMetadataIdToken(targetAudience: string): Promise<string> {
  try {
    const url = `http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/identity?audience=${encodeURIComponent(targetAudience)}`;
    const res = await fetch(url, {
      headers: {
        'Metadata-Flavor': 'Google'
      },
      // Low timeout for metadata server to avoid hanging if running locally without it
      signal: AbortSignal.timeout(2000)
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${res.statusText}`);
    }
    const token = await res.text();
    return token.trim();
  } catch (error: any) {
    throw new Error(`Metadata server identity token acquisition failed: ${error.message}`);
  }
}

/**
 * Exchanges a JWT assertion for an OpenID Connect (OIDC) ID token at the Google OAuth endpoint.
 */
async function getServiceAccountIdToken(serviceAccountKey: string, targetAudience: string): Promise<string> {
  const sa = JSON.parse(serviceAccountKey);
  const jwt = signJwtForIdToken(sa, targetAudience);

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt
    })
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed to exchange JWT for ID token: ${errText}`);
  }

  const data = (await res.json()) as { id_token: string };
  return data.id_token;
}

/**
 * Resolves a valid Google OIDC ID token for the target Cloud Run GPU service audience.
 */
async function getIdToken(targetAudience: string): Promise<string> {
  const nowMs = Date.now();
  
  // Skip GCP authentication for local testing
  if (targetAudience.startsWith('http://localhost') || targetAudience.startsWith('http://127.0.0.1')) {
    return 'local-dummy-token';
  }

  if (tokenCache && tokenCache.expiresAt > nowMs + 60000) {
    return tokenCache.token;
  }

  const saKey = process.env.VERTEX_SERVICE_ACCOUNT_KEY;
  let token = '';

  if (saKey && saKey.trim() !== '') {
    token = await getServiceAccountIdToken(saKey, targetAudience);
  } else {
    // Fallback to metadata server (Cloud Run IAM Identity)
    token = await getMetadataIdToken(targetAudience);
  }

  // ID tokens are typically valid for 1 hour. Cache for 50 minutes.
  tokenCache = {
    token,
    expiresAt: nowMs + 50 * 60 * 1000
  };

  return token;
}

/**
 * Dispatches the image generation request to the Cloud Run GPU custom prediction service.
 * Returns the output image as a base64 encoded string.
 */
export async function predictCloudRunGpu(workflowJson: object, base64Image: string): Promise<string> {
  const { gpu_service_url } = configs.cloud_run_gpu_settings;

  if (!gpu_service_url) {
    throw new Error('Cloud Run GPU configuration is incomplete: gpu_service_url is not set.');
  }

  // Ensure url ends without a trailing slash
  const baseUrl = gpu_service_url.replace(/\/+$/, '');
  const url = `${baseUrl}/predict`;

  const token = await getIdToken(baseUrl);

  const requestBody = {
    instances: [
      {
        workflow: workflowJson,
        image: base64Image
      }
    ]
  };

  console.log(`Sending prediction request to Cloud Run GPU: ${url}`);
  const start = Date.now();

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(requestBody)
  });

  console.log(`Cloud Run GPU request completed in ${((Date.now() - start) / 1000).toFixed(2)}s`);

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Cloud Run GPU Predict service returned status ${res.status}: ${errText}`);
  }

  const resData = (await res.json()) as {
    predictions?: Array<{ image?: string }>;
    error?: { message?: string };
  };

  if (resData.error) {
    throw new Error(`Cloud Run GPU endpoint error: ${resData.error.message || JSON.stringify(resData.error)}`);
  }

  const prediction = resData.predictions?.[0];
  if (!prediction || !prediction.image) {
    throw new Error(`Cloud Run GPU response is missing output image. Response: ${JSON.stringify(resData)}`);
  }

  return prediction.image;
}

/**
 * Checks the health of the Cloud Run GPU backend by querying its /health endpoint.
 */
export async function checkCloudRunGpuHealth(): Promise<boolean> {
  const { gpu_service_url } = configs.cloud_run_gpu_settings;
  if (!gpu_service_url) {
    return false;
  }
  const baseUrl = gpu_service_url.replace(/\/+$/, '');
  const url = `${baseUrl}/health`;
  try {
    const token = await getIdToken(baseUrl);
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${token}`
      },
      signal: AbortSignal.timeout(3000)
    });
    return res.status === 200;
  } catch (error) {
    console.error('Cloud Run GPU health check failed:', error);
    return false;
  }
}

