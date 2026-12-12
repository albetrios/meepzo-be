#!/usr/bin/env node
/**
 * Ensures Dockerfile.worker build/runtime stages stay in sync with Dockerfile, and that every
 * Dockerfile's `ARG NODE_VERSION` / `ARG PNPM_VERSION` default is the one pin — `.nvmrc` and
 * package.json `packageManager` (a plain `docker build` needs a literal default).
 * Exits 0 when in sync, 1 with a short diff hint when not.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseCommandLine } from '../setup/common/script.ts';

const repositoryRoot = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

const buildStageStart = /^FROM node:\$\{NODE_VERSION\}-alpine AS build$/m;
const runtimeStageStart = /^FROM node:\$\{NODE_VERSION\}-alpine AS runtime$/m;
const userNodeLine = /^USER node$/m;

const mcpBuildRunPattern = /RUN pnpm build && pnpm build:check[\s\S]*?^\s*fi\s*$/m;

function readDockerfile(fileName) {
  return readFileSync(join(repositoryRoot, fileName), 'utf8');
}

function extractBuildAndRuntime(dockerfileContents) {
  const buildMatch = buildStageStart.exec(dockerfileContents);
  const runtimeMatch = runtimeStageStart.exec(dockerfileContents);
  if (!(buildMatch && runtimeMatch)) {
    throw new Error('Could not find build or runtime stage markers');
  }

  const buildStartIndex = buildMatch.index;
  const runtimeStartIndex = runtimeMatch.index;
  const runtimeSection = dockerfileContents.slice(runtimeStartIndex);
  const userNodeMatch = userNodeLine.exec(runtimeSection);
  if (!userNodeMatch) {
    throw new Error('Could not find USER node in runtime stage');
  }

  // The build stage ends at the next FROM: a stage between build and runtime (the API image's
  // session-place) belongs to one Dockerfile only. Comment lines just above that FROM describe the
  // next stage, so they are not part of the build stage either.
  const nextStageMatch = /^FROM /m.exec(dockerfileContents.slice(buildStartIndex + 1));
  const buildEndIndex = nextStageMatch
    ? buildStartIndex + 1 + nextStageMatch.index
    : runtimeStartIndex;
  const build = dockerfileContents
    .slice(buildStartIndex, buildEndIndex)
    .replace(/(?:\n(?:#[^\n]*)?)+\s*$/, '\n');
  const runtimeEndIndex = runtimeStartIndex + userNodeMatch.index + userNodeMatch[0].length;
  const runtime = dockerfileContents.slice(runtimeStartIndex, runtimeEndIndex);

  return { build, runtime };
}

function normalizeLines(text) {
  return text
    .split('\n')
    .map((line) => line.trimEnd())
    .join('\n')
    .trim();
}

function normalizeBuild(build, { isMainDockerfile }) {
  let text = build;
  if (isMainDockerfile) {
    text = text.replace(/^ARG GENERATE_MCP_DOCS\s*$\n?/m, '');
    text = text.replace(mcpBuildRunPattern, 'RUN pnpm build && pnpm build:check');
  }
  return normalizeLines(text);
}

function printUnifiedDiff(leftLabel, left, rightLabel, right) {
  const leftLines = left.split('\n');
  const rightLines = right.split('\n');
  const maxLines = Math.min(40, Math.max(leftLines.length, rightLines.length));
  console.error(`--- ${leftLabel}`);
  console.error(`+++ ${rightLabel}`);
  for (let index = 0; index < maxLines; index++) {
    const leftLine = leftLines[index] ?? '';
    const rightLine = rightLines[index] ?? '';
    if (leftLine !== rightLine) {
      console.error(`-${leftLine}`);
      console.error(`+${rightLine}`);
    }
  }
  if (leftLines.length > maxLines || rightLines.length > maxLines) {
    console.error('... (truncated)');
  }
}

/** The `ARG <name>=<default>` defaults that differ from the pins, as messages. */
function toolchainPinDrift() {
  const node = readFileSync(join(repositoryRoot, '.nvmrc'), 'utf8').trim();
  const { packageManager = '' } = JSON.parse(
    readFileSync(join(repositoryRoot, 'package.json'), 'utf8'),
  );
  const pnpm = /^pnpm@(\d+\.\d+\.\d+)/.exec(packageManager)?.[1] ?? '';
  const drift = [];
  for (const fileName of ['Dockerfile', 'Dockerfile.worker', 'Dockerfile.agent']) {
    const contents = readDockerfile(fileName);
    for (const [name, pin, source] of [
      ['NODE_VERSION', node, '.nvmrc'],
      ['PNPM_VERSION', pnpm, 'package.json packageManager'],
    ]) {
      const declared = new RegExp(`^ARG ${name}=(\\S+)$`, 'm').exec(contents)?.[1];
      if (declared !== undefined && declared !== pin) {
        drift.push(`${fileName}: ARG ${name}=${declared}, but ${source} pins ${pin}`);
      }
    }
  }
  return drift;
}

function main() {
  parseCommandLine({ args: process.argv.slice(2) });
  const drift = toolchainPinDrift();
  if (drift.length > 0) {
    for (const line of drift) console.error(line);
    console.error('\nSet each ARG default to the pin, then run: pnpm docker:check-sync');
    process.exit(1);
  }

  const mainDockerfile = readDockerfile('Dockerfile');
  const workerDockerfile = readDockerfile('Dockerfile.worker');

  const mainStages = extractBuildAndRuntime(mainDockerfile);
  const workerStages = extractBuildAndRuntime(workerDockerfile);

  const normalizedMainBuild = normalizeBuild(mainStages.build, {
    isMainDockerfile: true,
  });
  const normalizedWorkerBuild = normalizeBuild(workerStages.build, {
    isMainDockerfile: false,
  });
  const normalizedMainRuntime = normalizeLines(mainStages.runtime);
  const normalizedWorkerRuntime = normalizeLines(workerStages.runtime);

  let hasError = false;

  if (normalizedMainBuild !== normalizedWorkerBuild) {
    hasError = true;
    console.error(
      'Dockerfile.worker build stage is out of sync with Dockerfile (after MCP normalization).',
    );
    printUnifiedDiff(
      'Dockerfile (build)',
      normalizedMainBuild,
      'Dockerfile.worker (build)',
      normalizedWorkerBuild,
    );
  }

  if (normalizedMainRuntime !== normalizedWorkerRuntime) {
    hasError = true;
    console.error('Dockerfile.worker runtime stage is out of sync with Dockerfile.');
    printUnifiedDiff(
      'Dockerfile (runtime)',
      normalizedMainRuntime,
      'Dockerfile.worker (runtime)',
      normalizedWorkerRuntime,
    );
  }

  if (hasError) {
    console.error(
      '\nUpdate Dockerfile.worker build/runtime to match Dockerfile, then run: pnpm docker:check-sync',
    );
    process.exit(1);
  }

  console.log('Dockerfile.worker build/runtime stages are in sync with Dockerfile.');
}

main();
