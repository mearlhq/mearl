import site from '@mearl/preset/installation-site.json';
import { latestExtensionDownload } from '../lib/extension-download';
import { repositoryUrl } from '../lib/reference-docs.mjs';

function toChromeManifestVersion(releaseVersion: string): string {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-beta\.(\d+))?$/.exec(releaseVersion);
  if (!match) throw new Error(`Invalid extension release version: ${releaseVersion}`);
  const build = match[4] === undefined ? '65535' : match[4];
  return `${match[1]}.${match[2]}.${match[3]}.${build}`;
}

export async function GET(): Promise<Response> {
  const release = await latestExtensionDownload();
  if (!release) throw new Error('Cannot publish Chrome update.xml without a release');
  const crxExtensionId = site.crxExtensionId;
  if (!crxExtensionId) throw new Error('Missing crxExtensionId in installation-site.json');
  const manifestVersion = toChromeManifestVersion(release.version);
  const codebaseUrl = `${repositoryUrl}/releases/download/v${release.version}/mearl-chrome-v${release.version}.crx`;
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gupdate xmlns="http://www.google.com/update2/response" protocol="2.0">',
    `  <app appid="${crxExtensionId}">`,
    `    <updatecheck codebase="${codebaseUrl}" version="${manifestVersion}" prodversionmin="120.0.0.0" />`,
    '  </app>',
    '</gupdate>',
    '',
  ].join('\n');
  return new Response(xml, {
    headers: { 'Content-Type': 'application/xml; charset=utf-8' },
  });
}
