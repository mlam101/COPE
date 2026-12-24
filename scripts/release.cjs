'use strict';
const fs = require('node:fs');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { assetName, repositoryName, trackOf } = require('../src/main/update-format');
const { createRelease, refresh, privateKey } = require('./sign-update.cjs');

const repo = repositoryName(process.env.GITHUB_REPOSITORY);
const channel = { repository: repo, publicKey: process.env.COPE_PUBLIC_KEY };
const branch = 'cope-updates';
const endpoint = 'repos/' + repo;
const file = endpoint + '/contents/latest.json';
function gh(...args) {
  const env = { ...process.env };
  delete env.COPE_SIGNING_KEY;
  return execFileSync('gh', args, { env, encoding: 'utf8' }).trim();
}
function readFeed() {
  const record = JSON.parse(gh('api', file + '?ref=' + branch));
  return { sha: record.sha, feed: JSON.parse(Buffer.from(record.content, 'base64').toString('utf8')) };
}
function writeFeed(previous, feed) {
  // GitHub checks the previous blob SHA, preventing concurrent lost updates.
  const args = ['api', '--method', 'PUT', file, '-f', 'branch=' + branch, '-f', 'message=Refresh signed Windows updates',
    '-f', 'content=' + Buffer.from(JSON.stringify(feed)).toString('base64')];
  if (previous.sha) args.push('-f', 'sha=' + previous.sha);
  gh(...args);
}
function versionFromTag() {
  const tag = process.env.GITHUB_REF_NAME || '';
  if (process.env.GITHUB_REF_TYPE !== 'tag' || !tag.startsWith('v') || !trackOf(tag.slice(1))) throw Error('Invalid tag');
  return tag.slice(1);
}
async function run() {
  const mode = process.argv[2];
  if (mode === 'prepare') {
    const version = versionFromTag();
    if (crypto.createPublicKey(channel.publicKey).asymmetricKeyType !== 'ed25519') throw Error('Invalid public key');
    fs.writeFileSync('config/update-channel.json', JSON.stringify(channel));
    for (const file of ['package.json', 'package-lock.json']) {
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
      pkg.version = version;
      if (pkg.packages) pkg.packages[''].version = version;
      fs.writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
    }
    return;
  }
  if (!['publish', 'renew'].includes(mode)) throw Error('Invalid command');
  const key = privateKey();
  const proof = Buffer.from('COPE release channel key check');
  if (key.asymmetricKeyType !== 'ed25519' || !crypto.verify(null, proof, channel.publicKey, crypto.sign(null, proof, key)))
    throw Error('Signing key does not match the repository public key');
  const exists = gh('api', endpoint + '/git/matching-refs/heads/' + branch, '--jq', '.[].ref')
    .split('\n').includes('refs/heads/' + branch);
  if (!exists && mode === 'renew') {
    console.log('Key verified. No signed release to renew yet.');
    return;
  }
  const previous = exists ? readFeed() : { feed: {} };
  if (mode === 'renew') {
    writeFeed(previous, refresh(previous.feed, channel, key));
    return;
  }
  const version = versionFromTag();
  const tag = 'v' + version;
  const notesFile = 'releases/' + tag + '.md';
  const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8').trim()
    : gh('api', '--method', 'POST', endpoint + '/releases/generate-notes', '-f', 'tag_name=' + tag, '--jq', '.body');
  const entry = await createRelease('dist', version, notes.slice(0, 3000), channel, key);
  const feed = refresh(previous.feed, channel, key, entry);
  fs.writeFileSync('dist/latest.json', JSON.stringify(feed));
  fs.writeFileSync('dist/notes.md', notes);
  const files = [false, true].map(portable => 'dist/' + assetName(version, portable));
  gh('release', 'create', tag, ...files, 'dist/latest.json', '--verify-tag', '--repo', repo,
    '--title', 'DuelLens ' + version, '--notes-file', 'dist/notes.md',
    ...(trackOf(version) === 'beta' ? ['--prerelease', '--latest=false'] : ['--latest']));
  if (!exists) gh('api', '--method', 'POST', endpoint + '/git/refs',
    '-f', 'ref=refs/heads/' + branch, '-f', 'sha=' + process.env.GITHUB_SHA);
  writeFeed(previous, feed);
}
run().catch(error => { console.error(error.message); process.exitCode = 1; });
