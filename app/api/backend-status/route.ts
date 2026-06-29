import { NextResponse } from 'next/server';
import { createClient } from '../../../utils/supabase/server';
import { configs } from '../../../utils/configLoader';
import { checkCloudRunGpuHealth } from '../../../utils/cloudRunGpuClient';

export async function GET() {
  try {
    // 1. Authenticate user via Supabase server-side client
    const supabase = await createClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ error: 'Unauthorized: Please sign in first' }, { status: 401 });
    }

    const useGpuEndpoint = configs.cloud_run_gpu_settings.use_cloud_run_gpu;
    let isOnline = false;

    if (useGpuEndpoint) {
      // Check Cloud Run GPU backend health
      isOnline = await checkCloudRunGpuHealth();
    } else {
      // Check Local ComfyUI backend health
      const comfyUrl = process.env.COMFYUI_URL || configs.comfyui_server;
      if (comfyUrl) {
        try {
          const res = await fetch(comfyUrl, {
            method: 'GET',
            signal: AbortSignal.timeout(3000)
          });
          // Even a 404 from ComfyUI API endpoint signifies the server is reachable and active
          isOnline = res.ok || res.status === 404;
        } catch {
          isOnline = false;
        }
      }
    }

    return NextResponse.json({
      status: isOnline ? 'online' : 'offline',
      mode: useGpuEndpoint ? 'Cloud GPU' : 'Local AI'
    });
  } catch (error) {
    console.error('Failed to check backend status:', error);
    // Fail safe/closed
    return NextResponse.json({ 
      status: 'offline', 
      mode: 'Unknown',
      error: 'Internal server error' 
    }, { status: 500 });
  }
}
