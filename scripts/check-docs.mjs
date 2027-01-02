import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_PACKAGE_README_LINES = 260;

function walkMarkdown(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (
      ['node_modules', '.git', 'dist', 'dist_chrome', '.astro', 'coverage'].includes(entry.name)
    ) {
      continue;
    }
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walkMarkdown(full, out);
    else if (entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

function stripFencedCodeBlocks(markdown) {
  const lines = markdown.split(/\r?\n/);
  const out = [];
  let inFence = false;
  for (const line of lines) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      out.push('');
      continue;
    }
    out.push(inFence ? '' : line);
  }
  return out.join('\n');
}

function slugifyHeading(heading) {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[`*~]/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-');
}

function createAnchorLookup() {
  const cache = new Map();
  return function getAnchors(filePath) {
    if (cache.has(filePath)) return cache.get(filePath);
    const cleaned = stripFencedCodeBlocks(readFileSync(filePath, 'utf8'));
    const anchors = new Set();
    for (const line of cleaned.split('\n')) {
      const heading = line.match(/^#{1,6}\s+(.+)$/);
      if (heading) anchors.add(slugifyHeading(heading[1]));
      for (const htmlAnchor of line.matchAll(/<a\s+id="([^"]+)"/g)) anchors.add(htmlAnchor[1]);
    }
    cache.set(filePath, anchors);
    return anchors;
  };
}

function checkLicensePosition(relPath, cleaned, errors) {
  const lines = cleaned.split('\n');
  const licenseIndex = lines.findIndex(line => /^##\s+(License|许可证)\s*$/i.test(line));
  if (licenseIndex === -1) return;
  const trailing = lines.slice(licenseIndex + 1);
  if (trailing.some(line => /^#{1,6}\s+/.test(line))) {
    errors.push(`${relPath}: found heading after "## License"; keep License as the final section.`);
  }
  const paragraphs = trailing
    .join('\n')
    .trim()
    .split(/\n{2,}/)
    .filter(Boolean);
  if (paragraphs.length > 1) {
    errors.push(
      `${relPath}: found extra paragraphs after "## License"; move content into an earlier section or docs/.`,
    );
  }
}

export function runDocsCheck(baseDir = rootDir) {
  const errors = [];
  const getAnchors = createAnchorLookup();
  const toPosixRel = file => relative(baseDir, file).replaceAll('\\', '/');
  const packageReadmes = new Set(['packages', 'plugins', 'website']
    .map(folder => join(baseDir, folder))
    .filter(existsSync)
    .flatMap(folder => walkMarkdown(folder))
    .filter(file => /README(\.zh-CN)?\.md$/.test(file)));
  const readmeFiles = [
    join(baseDir, 'README.md'),
    join(baseDir, 'README.zh-CN.md'),
    ...packageReadmes,
    join(baseDir, 'skills/README.md'),
    join(baseDir, 'skills/README.zh-CN.md'),
  ].filter(file => existsSync(file));

  const docsFiles = existsSync(join(baseDir, 'docs')) ? walkMarkdown(join(baseDir, 'docs')) : [];
  const guideDir = join(baseDir, 'packages/client/guides');
  const guideFiles = existsSync(guideDir) ? walkMarkdown(guideDir) : [];

  for (const file of readmeFiles) {
    const relPath = toPosixRel(file);
    const raw = readFileSync(file, 'utf8');
    const cleaned = stripFencedCodeBlocks(raw);
    const lineCount = raw.split(/\r?\n/).length;

    if (packageReadmes.has(file) && lineCount > MAX_PACKAGE_README_LINES) {
      errors.push(
        `${relPath}: ${lineCount} lines exceeds the ${MAX_PACKAGE_README_LINES}-line package README budget. Move detailed contracts to docs/ or REFERENCE.md.`,
      );
    }

    checkLicensePosition(relPath, cleaned, errors);

    if (relPath === 'README.md' || relPath.endsWith('/README.md')) {
      const sibling = file.replace(/README\.md$/, 'README.zh-CN.md');
      if (existsSync(sibling)) {
        const primarySections = cleaned.split('\n').filter(line => /^##\s+/.test(line)).length;
        const siblingSections = stripFencedCodeBlocks(readFileSync(sibling, 'utf8'))
          .split('\n')
          .filter(line => /^##\s+/.test(line)).length;
        if (primarySections !== siblingSections) {
          errors.push(
            `${relPath} vs ${toPosixRel(sibling)}: top-level "##" section count mismatch (${primarySections} vs ${siblingSections}).`,
          );
        }
      }
    }
  }

  for (const file of guideFiles) {
    const relPath = toPosixRel(file);
    const raw = readFileSync(file, 'utf8');
    const cleaned = stripFencedCodeBlocks(raw);
    if (/^##\s+(?:目录|Contents|Table of Contents)\s*$/im.test(cleaned)) {
      errors.push(
        `${relPath}: omit "## Contents" TOC blocks from CLI guides; they add noise to terminal output.`,
      );
    }
    if (relPath.endsWith('related-skills.md') && /\bnpx\s+@mearl\/setup\b/.test(raw)) {
      errors.push(
        `${relPath}: use the {{setup}} placeholder instead of hardcoding "npx @mearl/setup".`,
      );
    }
  }

  const linkCheckFiles = [...new Set([...readmeFiles, ...docsFiles, ...guideFiles])];
  for (const file of linkCheckFiles) {
    const relPath = toPosixRel(file);
    const cleaned = stripFencedCodeBlocks(readFileSync(file, 'utf8'));
    for (const match of cleaned.matchAll(/(?<!!)\[[^\]\n]+\]\(([^)\s]+)\)/g)) {
      const rawHref = match[1];
      if (/^(https?:|mailto:)/i.test(rawHref)) continue;
      if (rawHref.startsWith('#')) {
        const anchor = rawHref.slice(1);
        if (anchor && !getAnchors(file).has(anchor)) {
          errors.push(`${relPath}: missing anchor "#${anchor}" in current file.`);
        }
        continue;
      }
      const [relTarget, anchor] = rawHref.split('#');
      const targetPath = resolve(dirname(file), relTarget);
      if (!existsSync(targetPath)) {
        errors.push(`${relPath}: broken relative link "${rawHref}".`);
        continue;
      }
      if (anchor && targetPath.endsWith('.md')) {
        const anchors = getAnchors(targetPath);
        if (!anchors.has(anchor)) {
          errors.push(`${relPath}: missing anchor "#${anchor}" in "${relTarget}".`);
        }
      }
    }
  }

  return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = runDocsCheck();
  if (errors.length > 0) {
    console.error(`Documentation check failed (${errors.length} issue${errors.length === 1 ? '' : 's'}):`);
    for (const error of errors) console.error(`  - ${error}`);
    process.exit(1);
  }
  console.log('Documentation checks passed.');
}
