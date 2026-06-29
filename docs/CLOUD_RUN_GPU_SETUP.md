# Production Cloud Run GPU Setup Guide

This guide explains how to deploy the ComfyUI image-generation pipeline to a Google Cloud Run service with GPU acceleration (NVIDIA L4) and configure the Next.js web application to route requests to it.

Using Cloud Run with GPU allows the backend to automatically **scale to zero** when idle. This completely eliminates the monthly idle cost of keeping a GPU warm, billing you only by the second during active generations.

---

## 1. The Cold Start Trade-Off

When scaling to zero, a request sent to a stopped instance will trigger a **cold start** of approximately **1.5 to 2 minutes**:
* **Infrastructure Boot (5–10 seconds)**: Cloud Run provisions the virtual machine, attaches the GPU, and starts the container.
* **Model Loading (60–90 seconds)**: The container startup script boots ComfyUI and loads the ~10GB model checkpoints (SDXL base, SAM 3.1, and ControlNet Depth) into the GPU's memory.

Subsequent generations from the same or other users within the active container keep-alive window (typically ~15 minutes after the last request) will complete in near-realtime (approx. 10–15 seconds).

---

## 2. Building and Pushing the Container

The required container deployment files are located in the [docker_cloud_run_gpu/](docker_cloud_run_gpu/) folder:
* **[docker_cloud_run_gpu/Dockerfile](docker_cloud_run_gpu/Dockerfile)**: Standard CUDA runtime setup that installs dependencies, ComfyUI, downloads checkpoints, and installs custom preprocessors.
* **[docker_cloud_run_gpu/vertex_predictor.py](docker_cloud_run_gpu/vertex_predictor.py)**: Python wrapper serving an HTTP server on port `8080` to bridge Cloud Run requests to the local ComfyUI API.

Run these commands from your project root folder:

**Bash (Linux/macOS):**
```bash
# Set your GCP project ID variable
export YOUR_GCP_PROJECT_ID=roof-tile-visualizer

# Authenticate docker with Artifact Registry
gcloud auth configure-docker us-central1-docker.pkg.dev

# Create the Artifact Registry Repository (if not already created)
gcloud artifacts repositories create roof-tile-visualizer-repo --repository-format=docker --location=us-central1

# Build the image using the docker_cloud_run_gpu/ folder context
docker build -t us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest -f docker_cloud_run_gpu/Dockerfile docker_cloud_run_gpu/

# Push the built container
docker push us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest
```

**PowerShell (Windows):**
```powershell
# Set your GCP project ID variable
$YOUR_GCP_PROJECT_ID = "roof-tile-visualizer"

# Authenticate docker with Artifact Registry
gcloud auth configure-docker us-central1-docker.pkg.dev

# Create the Artifact Registry Repository (if not already created)
gcloud artifacts repositories create roof-tile-visualizer-repo --repository-format=docker --location=us-central1

# Build the image using the docker_cloud_run_gpu/ folder context
docker build -t "us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest" -f docker_cloud_run_gpu/Dockerfile docker_cloud_run_gpu/

# Push the built container
docker push "us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest"
```

### Optional: Renaming an Existing Image in Artifact Registry
If you have already built and pushed the container under the name `comfyui-vertex` and want to rename it to `comfyui-gpu`, you cannot tag across different package names using `gcloud` remotely. Instead, do one of the following:

#### Option A: Re-build and Push (Recommended)
If your local Docker cache is warm, you can simply rebuild with the correct tag and push:

**Bash:**
```bash
docker build -t us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest -f docker_cloud_run_gpu/Dockerfile docker_cloud_run_gpu/
docker push us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest
```
**PowerShell:**
```powershell
docker build -t "us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest" -f docker_cloud_run_gpu/Dockerfile docker_cloud_run_gpu/
docker push "us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest"
```

#### Option B: Pull, Tag, and Push
If you don't want to re-run the build context:

**Bash:**
```bash
docker pull us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-vertex:latest
docker tag us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-vertex:latest \
  us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest
docker push us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest
```
**PowerShell:**
```powershell
docker pull "us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-vertex:latest"
docker tag "us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-vertex:latest" `
  "us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest"
docker push "us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest"
```

Once the new image is pushed, you can clean up the old `comfyui-vertex` package:
```bash
gcloud artifacts packages delete comfyui-vertex \
  --repository=roof-tile-visualizer-repo \
  --location=us-central1 \
  --quiet
```


---

## 3. Deploying to Cloud Run with GPU

Deploy the container using the Google Cloud CLI (ensure you are using `us-central1` or another region that supports L4 GPU instances in Cloud Run):

**Bash (Linux/macOS):**
```bash
# Set your GCP project ID variable (if not already set in the current terminal session)
export YOUR_GCP_PROJECT_ID=roof-tile-visualizer

gcloud beta run deploy comfyui-gpu-service \
  --image=us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest \
  --gpu=1 \
  --gpu-type=nvidia-l4 \
  --cpu=4 \
  --memory=16Gi \
  --min-instances=0 \
  --max-instances=1 \
  --region=us-central1 \
  --no-allow-unauthenticated \
  --no-gpu-zonal-redundancy
```

**PowerShell (Windows):**
```powershell
# Set your GCP project ID variable (if not already set in the current terminal session)
$YOUR_GCP_PROJECT_ID = "roof-tile-visualizer"

gcloud beta run deploy comfyui-gpu-service `
  --image="us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest" `
  --gpu=1 `
  --gpu-type=nvidia-l4 `
  --cpu=4 `
  --memory=16Gi `
  --min-instances=0 `
  --max-instances=1 `
  --region=us-central1 `
  --no-allow-unauthenticated `
  --no-gpu-zonal-redundancy
```

### Key Parameters:
* `--gpu=1`: Allocates one GPU to the container instance.
* `--gpu-type=nvidia-l4`: Requests the newer, faster NVIDIA L4 architecture.
* `--cpu=4` and `--memory=16Gi`: Meets the minimum CPU/Memory requirements for the L4 GPU.
* `--min-instances=0`: Allows the service to scale down to zero when idle, eliminating idle costs.
* `--max-instances=1`: Caps scaling at exactly 1 instance to control active costs.
* `--no-allow-unauthenticated`: Secures the service so only your authenticated Next.js backend can invoke it.
* `--no-gpu-zonal-redundancy`: Disables zonal redundancy to reduce costs. Since we are only deploying one instance, this setting has no impact on availability. If you need higher availability, you can enable zonal redundancy by removing this flag.

Note down the **Service URL** generated (e.g., `https://comfyui-gpu-service-xxxxxx-uc.a.run.app`).

---

## 4. Configuring the Web Application

To route requests from your Next.js application to the Cloud Run GPU backend, update your environment variables in `.env.local` (local development) or your frontend's Cloud Run environment settings:

```ini
# Enable Cloud Run GPU Routing
GPU_USE_ENDPOINT=true

# Service URL of your deployed Cloud Run GPU container
GPU_SERVICE_URL=https://comfyui-gpu-service-xxxxxx-uc.a.run.app

# Local Development Only: Service Account Private Key JSON (on a single line)
# Used locally to generate ID tokens to authenticate requests to the secure GPU backend.
# (Note: Leave blank when deployed to Cloud Run in production, as it inherits permissions automatically).
VERTEX_SERVICE_ACCOUNT_KEY='{"type": "service_account", "project_id": "...", ...}'
```

---

## 5. Security & Service Accounts

### Production (Cloud Run Frontend to Cloud Run Backend)
When deployed to Cloud Run, your Next.js frontend runs under a service account. To grant the frontend access to invoke the private GPU backend:
1. Identify the service account used by your Next.js frontend (default: `project-number-compute@developer.gserviceaccount.com`). Cloud run console, then find the service --> revisions tab --> security tab --> service account
2. Grant it the **Cloud Run Invoker** (`roles/run.invoker`) role on the backend `comfyui-gpu-service` service:
   ```bash
   gcloud run services add-iam-policy-binding comfyui-gpu-service `
     --member="serviceAccount:YOUR_FRONTEND_SERVICE_ACCOUNT" `
     --role="roles/run.invoker" `
     --region=us-central1
   ```

### Local Development
When testing locally, the Next.js app will parse `VERTEX_SERVICE_ACCOUNT_KEY` to authenticate against the private Cloud Run URL. Ensure the service account associated with the key has the **Cloud Run Invoker** role. IAM & Admin -> Service Accounts -> Select service account -> Keys -> Add Key -> Create new key, select JSON -> Create. JSON will be downloaded, copy the entire JSON object, and paste it as a single-line string wrapped in single quotes

---

## 6. Verification

Verify the connection, authentication tokens, and end-to-end rendering by running the standalone TypeScript test script:

```bash
npx ts-node tests/test_cloud_run_gpu.ts
```

This script reads a sample image, generates a Google ID token for the audience of your GPU service, sends the request, waits for ComfyUI to complete model generation, and saves the output to `tests/gpu_test_output.png`.
