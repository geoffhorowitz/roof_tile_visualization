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

The required container deployment files are located in the [docker/](docker/) folder:
* **[docker/Dockerfile](docker/Dockerfile)**: Standard CUDA runtime setup that installs dependencies, ComfyUI, downloads checkpoints, and installs custom preprocessors.
* **[docker/vertex_predictor.py](docker/vertex_predictor.py)**: Python wrapper serving an HTTP server on port `8080` to bridge Cloud Run requests to the local ComfyUI API.

Run these commands from your project root folder:
```bash
# Authenticate docker with Artifact Registry
gcloud auth configure-docker us-central1-docker.pkg.dev

# Create the Artifact Registry Repository (if not already created)
gcloud artifacts repositories create roof-tile-visualizer-repo --repository-format=docker --location=us-central1

# Build the image using the docker/ folder context
docker build -t us-central1-docker.pkg.dev/YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest -f docker/Dockerfile docker/

# Push the built container
docker push us-central1-docker.pkg.dev/YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest
```

---

## 3. Deploying to Cloud Run with GPU

Deploy the container using the Google Cloud CLI (ensure you are using `us-central1` or another region that supports L4 GPU instances in Cloud Run):

```bash
gcloud beta run deploy comfyui-gpu-service \
  --image=us-central1-docker.pkg.dev/YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest \
  --gpu=1 \
  --gpu-type=nvidia-l4 \
  --cpu=4 \
  --memory=16Gi \
  --max-instances=1 \
  --region=us-central1 \
  --no-allow-unauthenticated
```

### Key Parameters:
* `--gpu=1`: Allocates one GPU to the container instance.
* `--gpu-type=nvidia-l4`: Requests the newer, faster NVIDIA L4 architecture.
* `--cpu=4` and `--memory=16Gi`: Meets the minimum CPU/Memory requirements for the L4 GPU.
* `--max-instances=1`: Caps scaling at exactly 1 instance to control active costs.
* `--no-allow-unauthenticated`: Secures the service so only your authenticated Next.js backend can invoke it.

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
1. Identify the service account used by your Next.js frontend (default: `project-number-compute@developer.gserviceaccount.com`).
2. Grant it the **Cloud Run Invoker** (`roles/run.invoker`) role on the backend `comfyui-gpu-service` service:
   ```bash
   gcloud run services add-iam-policy-binding comfyui-gpu-service \
     --member="serviceAccount:YOUR_FRONTEND_SERVICE_ACCOUNT" \
     --role="roles/run.invoker" \
     --region=us-central1
   ```

### Local Development
When testing locally, the Next.js app will parse `VERTEX_SERVICE_ACCOUNT_KEY` to authenticate against the private Cloud Run URL. Ensure the service account associated with the key has the **Cloud Run Invoker** role.

---

## 6. Verification

Verify the connection, authentication tokens, and end-to-end rendering by running the standalone TypeScript test script:

```bash
npx ts-node tests/test_cloud_run_gpu.ts
```

This script reads a sample image, generates a Google ID token for the audience of your GPU service, sends the request, waits for ComfyUI to complete model generation, and saves the output to `tests/gpu_test_output.png`.
