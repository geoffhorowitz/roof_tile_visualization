# Production Cloud Run Next.js Deployment Guide

This guide explains how to deploy the Next.js frontend web application to a Google Cloud Run service and configure it to route requests to the Cloud Run GPU backend.

Using Cloud Run for the web frontend allows it to scale down to zero when idle, saving costs, and automatically scale up when traffic increases.

---

## 1. Directory Structure

The Next.js container configuration consists of:
* **[docker_nextjs/Dockerfile](docker_nextjs/Dockerfile)**: Multi-stage alpine-based build setup that installs dependencies, builds Next.js using `output: "standalone"`, and runs the production server.
* **[.dockerignore](.dockerignore)**: Ignored paths file (in the project root) to exclude node modules, local environment variables, and build caches.

---

## 2. Building and Testing Locally

Run these commands from your project root folder:

### 1. Build the Docker Image
To compile the Next.js application within a container build context:
```bash
docker build -t roof-tile-visualizer-nextjs:latest -f docker_nextjs/Dockerfile .
```

### 2. Local Container Execution & Inter-Container Communication

Since the Next.js frontend runs in a container, you must configure how it connects to the ComfyUI backend (whether the backend is running directly on the host machine or inside its own GPU container).

#### Scenario A (Recommended): Bridging Next.js Container to ComfyUI/GPU Wrapper on the Host

This method works on all platforms (Windows, macOS, Linux, and WSL2). It uses standard port mapping to make the Next.js app accessible, and maps the host gateway to let the container reach services running on the host.

1. **Configure environment variable**:
   In your `.env.local`, configure the app to use the gateway alias:
   ```ini
   COMFYUI_URL=http://host.docker.internal:8188  # (Use 8080 if talking to the containerized GPU wrapper)
   ```
2. **Start the Next.js container mapping the host gateway**:
   ```bash
   docker run -d \
     -p 3000:3000 \
     --add-host=host.docker.internal:host-gateway \
     --env-file .env.local \
     --name roof-tile-visualizer-nextjs \
     roof-tile-visualizer-nextjs:latest
   ```
3. **Access the application**:
   Open your web browser and navigate to **`http://localhost:3000`**.

---

#### Scenario B: Using a Shared Host Network Namespace (Linux Native Only)

This binds the container directly to the host's ports, so internal calls to localhost route to the host machine.

> [!WARNING]
> **WSL2 / Docker Desktop Warning:** Do not use this method on WSL2, Windows, or macOS running Docker Desktop. Docker Desktop isolates host-networking inside its own utility VM, making port `3000` unreachable from your WSL distribution or Windows web browser. Use **Scenario A** instead.

1. **Start the GPU/ComfyUI service**:
   Ensure ComfyUI is running on your host (e.g., port `8188`), or start your GPU container using the host network:
   ```bash
   docker run -d --network="host" --gpus all --name comfyui-gpu us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest
   ```
2. **Configure environment variable**:
   In your `.env.local`, configure the Next.js app to point to localhost:
   ```ini
   COMFYUI_URL=http://127.0.0.1:8188  # (or http://127.0.0.1:8080 if using the containerized wrapper)
   ```
3. **Start the Next.js container**:
   ```bash
   docker run -d \
     --network="host" \
     --env-file .env.local \
     --name roof-tile-visualizer-nextjs \
     roof-tile-visualizer-nextjs:latest
   ```
4. **Access the application**:
   Open your web browser and navigate to **`http://localhost:3000`**.

---

#### Scenario C: Using a Custom Docker Network (Cross-Platform)

If you run both the GPU backend container and the Next.js frontend container locally, you can attach them to a custom Docker bridge network to let them resolve each other by container name.

1. **Create a local Docker network**:
   ```bash
   docker network create roof-tile-net
   ```
2. **Start the GPU container on this network**:
   Start your GPU container naming it `comfyui-gpu` and exposing port `8080`:
   ```bash
   docker run -d \
     --network=roof-tile-net \
     --name comfyui-gpu \
     -p 8080:8080 \
     --gpus all \
     us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/comfyui-gpu:latest
   ```
3. **Configure environment variable**:
   In your `.env.local`, set the target host to use the container name:
   ```ini
   COMFYUI_URL=http://comfyui-gpu:8080
   ```
4. **Start the Next.js container on the same network**:
   ```bash
   docker run -d \
     --network=roof-tile-net \
     -p 3000:3000 \
     --env-file .env.local \
     --name roof-tile-visualizer-nextjs \
     roof-tile-visualizer-nextjs:latest
   ```
5. **Access the application**:
   Open your web browser and navigate to **`http://localhost:3000`**.

### 3. Cleanup Local Test Containers
```bash
docker stop roof-tile-visualizer-nextjs
docker rm roof-tile-visualizer-nextjs
```

---

## 3. Pushing the Image to GCP

We use Google Cloud Build to compile the docker container remotely on GCP and push it to Google Artifact Registry:

```bash
# 1. Set your GCP project ID variable
export YOUR_GCP_PROJECT_ID=roof-tile-visualizer

# 2. Create the Artifact Registry Repository (if not already created)
gcloud artifacts repositories create roof-tile-visualizer-repo --repository-format=docker --location=us-central1

# 3. Submit build context from project root to Cloud Build
gcloud builds submit --tag us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/nextjs-app:latest --config=docker_nextjs/Dockerfile .
```
*Note: In the gcloud builds command, we specify the Dockerfile location with `-f docker_nextjs/Dockerfile` if using custom config, but it's typically simpler to build with the default Artifact Registry pipeline:*
```bash
gcloud builds submit --tag us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/nextjs-app:latest -f docker_nextjs/Dockerfile .
```

---

## 4. Deploying to Cloud Run

Once the image is in Artifact Registry, deploy it to Google Cloud Run in the same region as the GPU service to avoid cross-region latency/network costs:

```bash
export YOUR_GCP_PROJECT_ID=roof-tile-visualizer
export REGION=us-central1

gcloud run deploy roof-tile-visualizer-nextjs \
  --image=us-central1-docker.pkg.dev/$YOUR_GCP_PROJECT_ID/roof-tile-visualizer-repo/nextjs-app:latest \
  --region=$REGION \
  --allow-unauthenticated \
  --set-env-vars="GPU_USE_ENDPOINT=true,GPU_SERVICE_URL=https://comfyui-gpu-service-xxxxxx-uc.a.run.app,NEXT_PUBLIC_SUPABASE_URL=https://your-supabase-url.supabase.co,NEXT_PUBLIC_SUPABASE_ANON_KEY=your-supabase-anon-key"
```

### Key Parameters:
* `--allow-unauthenticated`: Exposes the Next.js app to the public web.
* `--set-env-vars`: Injects production backend and Supabase configurations at runtime.

---

## 5. Security & IAM Permissions

When deployed to Cloud Run, your Next.js application runs under a runtime service account. To invoke the secure, private GPU service, the Next.js frontend service account must have permission:

1. Identify the default Compute service account of the frontend (typically `project-number-compute@developer.gserviceaccount.com`).
2. Grant it the **Cloud Run Invoker** (`roles/run.invoker`) role on the backend `comfyui-gpu-service`:
   ```bash
   gcloud run services add-iam-policy-binding comfyui-gpu-service \
     --member="serviceAccount:YOUR_FRONTEND_SERVICE_ACCOUNT" \
     --role="roles/run.invoker" \
     --region=us-central1
   ```
