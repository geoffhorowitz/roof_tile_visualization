import { loadEnvConfig } from '@next/env';
loadEnvConfig(process.cwd());

async function runTest() {
  const { checkCloudRunGpuHealth } = await import('../utils/cloudRunGpuClient');
  const { configs } = await import('../utils/configLoader');
  
  console.log('--- Testing Backend Health Checks ---');
  console.log('Use GPU Service:', configs.cloud_run_gpu_settings.use_cloud_run_gpu);
  console.log('GPU URL:', configs.cloud_run_gpu_settings.gpu_service_url);
  console.log('Local ComfyUI URL:', process.env.COMFYUI_URL || configs.comfyui_server);

  if (configs.cloud_run_gpu_settings.use_cloud_run_gpu) {
    console.log('Checking Cloud Run GPU health...');
    const result = await checkCloudRunGpuHealth();
    console.log('Cloud Run GPU Health result:', result ? '✅ ONLINE' : '❌ OFFLINE');
  } else {
    console.log('Checking Local ComfyUI health...');
    const comfyUrl = process.env.COMFYUI_URL || configs.comfyui_server;
    try {
      const res = await fetch(comfyUrl, { method: 'GET', signal: AbortSignal.timeout(3000) });
      const isOnline = res.ok || res.status === 404;
      console.log('Local ComfyUI health check status:', res.status);
      console.log('Local ComfyUI Health result:', isOnline ? '✅ ONLINE' : '❌ OFFLINE');
    } catch (e: any) {
      console.log('Local ComfyUI Health check error:', e.message);
      console.log('Local ComfyUI Health result: ❌ OFFLINE');
    }
  }
}

runTest().catch(console.error);
