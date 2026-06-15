import fs from 'fs';
import path from 'path';
import { predictCloudRunGpu } from '../utils/cloudRunGpuClient';
import configs from '../utils/configLoader';

async function runTest() {
  console.log('--- Testing Cloud Run GPU Client Connection ---');
  console.log('GPU Service URL:', configs.cloud_run_gpu_settings.gpu_service_url);
  console.log('Use Cloud Run GPU toggle:', configs.cloud_run_gpu_settings.use_cloud_run_gpu);

  // Check if configuration is present
  if (!configs.cloud_run_gpu_settings.gpu_service_url) {
    console.warn('⚠️ Warning: Cloud Run GPU Service URL is missing in environment variables.');
    console.log('Please configure GPU_SERVICE_URL in .env.local to run this test against a live service.');
    console.log('Or verify that you have set VERTEX_SERVICE_ACCOUNT_KEY if running locally.');
    console.log('This test will run in mock validation mode (simulating auth and calling endpoint with placeholder values).');
  }

  // Load house.jpg from public folder
  const houseImagePath = path.join(process.cwd(), 'public/house.jpg');
  if (!fs.existsSync(houseImagePath)) {
    console.error(`❌ Error: House image not found at ${houseImagePath}`);
    process.exit(1);
  }

  console.log(`Loading input image from ${houseImagePath}...`);
  const imageBuffer = fs.readFileSync(houseImagePath);
  const base64Input = imageBuffer.toString('base64');

  // Simple test workflow JSON (just a LoadImage node mapping to simulate ComfyUI)
  const testWorkflow = {
    "9": {
      "class_type": "LoadImage",
      "inputs": {
        "image": "input.png"
      }
    }
  };

  try {
    console.log('Sending test prediction request to Cloud Run GPU Service...');
    const startTime = Date.now();
    const base64Output = await predictCloudRunGpu(testWorkflow, base64Input);
    const duration = ((Date.now() - startTime) / 1000).toFixed(2);
    
    console.log(`✅ Success! Received response from Cloud Run GPU in ${duration}s.`);
    const outputBuffer = Buffer.from(base64Output, 'base64');
    const outputPath = path.join(process.cwd(), 'tests/gpu_test_output.png');
    fs.writeFileSync(outputPath, outputBuffer);
    console.log(`Saved output image to ${outputPath}`);
  } catch (err: any) {
    console.error('❌ Cloud Run GPU Prediction failed:', err.message);
    console.log('\nNote: This is expected if you do not have a live service URL configured or if your Service Account Key is missing.');
  }
}

runTest();
