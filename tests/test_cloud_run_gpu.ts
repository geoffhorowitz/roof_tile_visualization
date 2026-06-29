import fs from 'fs';
import path from 'path';
import { loadEnvConfig } from '@next/env';

// Load environment variables from .env.local (and other env files)
loadEnvConfig(process.cwd());

async function runTest() {
  const { default: configs } = await import('../utils/configLoader');
  const { predictCloudRunGpu } = await import('../utils/cloudRunGpuClient');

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

  // Complete workflow JSON matching production to satisfy ComfyUI's graph validation
  const testWorkflow = {
    "3": {
      "class_type": "KSampler",
      "inputs": {
        "seed": Math.floor(Math.random() * 10000000),
        "steps": configs.sampler_settings.steps,
        "cfg": configs.sampler_settings.cfg,
        "sampler_name": configs.sampler_settings.sampler_name,
        "scheduler": configs.sampler_settings.scheduler,
        "denoise": configs.sampler_settings.denoise,
        "model": ["4", 0],
        "positive": ["17", 0],
        "negative": ["17", 1],
        "latent_image": ["8", 0]
      }
    },
    "4": {
      "class_type": "CheckpointLoaderSimple",
      "inputs": {
        "ckpt_name": configs.sdxl_checkpoint
      }
    },
    "6": {
      "class_type": "CLIPTextEncode",
      "inputs": {
        "text": configs.prompts.positive_prompt_template.replace('{prompt}', configs.prompts.default_tile_prompt),
        "clip": ["4", 1]
      }
    },
    "7": {
      "class_type": "CLIPTextEncode",
      "inputs": {
        "text": configs.prompts.negative_prompt,
        "clip": ["4", 1]
      }
    },
    "8": {
      "class_type": "VAEEncodeForInpaint",
      "inputs": {
        "pixels": ["9", 0],
        "vae": ["4", 2],
        "mask": ["14", 0],
        "grow_mask_by": configs.sam_settings.grow_mask_by
      }
    },
    "9": {
      "class_type": "LoadImage",
      "inputs": {
        "image": "input.png"
      }
    },
    "10": {
      "class_type": "VAEDecode",
      "inputs": {
        "samples": ["3", 0],
        "vae": ["4", 2]
      }
    },
    "11": {
      "class_type": "SaveImage",
      "inputs": {
        "filename_prefix": configs.local_paths.save_filename_prefix,
        "images": ["10", 0]
      }
    },
    "12": {
      "class_type": "CheckpointLoaderSimple",
      "inputs": {
        "ckpt_name": configs.sam_checkpoint
      }
    },
    "14": {
      "class_type": "SAM3_Detect",
      "inputs": {
        "model": ["12", 0],
        "image": ["9", 0],
        "conditioning": ["18", 0],
        "threshold": configs.sam_settings.threshold,
        "refine_iterations": configs.sam_settings.refine_iterations,
        "individual_masks": configs.sam_settings.individual_masks
      }
    },
    "18": {
      "class_type": "CLIPTextEncode",
      "inputs": {
        "text": "roof:10",
        "clip": ["12", 1]
      }
    },
    "15": {
      "class_type": "ControlNetLoader",
      "inputs": {
        "control_net_name": configs.controlnet_checkpoint
      }
    },
    "16": {
      "class_type": "MiDaS-DepthMapPreprocessor",
      "inputs": {
        "image": ["9", 0],
        "a": configs.midas_settings.a,
        "bg_threshold": configs.midas_settings.bg_threshold,
        "resolution": configs.midas_settings.resolution
      }
    },
    "17": {
      "class_type": "ControlNetApplyAdvanced",
      "inputs": {
        "strength": configs.controlnet_settings.strength,
        "start_percent": configs.controlnet_settings.start_percent,
        "end_percent": configs.controlnet_settings.end_percent,
        "positive": ["6", 0],
        "negative": ["7", 0],
        "control_net": ["15", 0],
        "image": ["16", 0]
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
