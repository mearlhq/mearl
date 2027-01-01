import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SHIM_URL = pathToFileURL(join(dirname(fileURLToPath(import.meta.url)), 'shim.mjs')).href;
const RELATIVE_OPENCLI_RE = /^(?:\.\.\/)+(?:src\/)?(?:registry|types|errors|logger|utils|browser|index)(?:\.(?:ts|js|mjs))?$/;

export async function resolve(specifier, context, nextResolve) {
  if (specifier === '@jackwener/opencli/download' || specifier.startsWith('@jackwener/opencli/download/')) {
    throw new Error(
      `mearl-opencli 不支持 OpenCLI 媒体/文章下载模块 (${specifier})；视频或音频下载请使用 Mearl 社区 video-downloader Skill（安装：npx @mearl/setup plugin install F-loat/mearl-skills --skill video-downloader --yes）`,
    );
  }
  if (
    specifier === '@jackwener/opencli' ||
    specifier.startsWith('@jackwener/opencli/') ||
    RELATIVE_OPENCLI_RE.test(specifier)
  ) {
    return { url: SHIM_URL, shortCircuit: true };
  }
  return nextResolve(specifier, context);
}
