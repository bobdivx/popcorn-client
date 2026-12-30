import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('Dockerfile frontend', () => {
  const dockerfiles = ['Dockerfile', 'docker/Dockerfile'];

  for (const file of dockerfiles) {
    it(`${file} reste constructible sans BuildKit et limite la durée du build`, () => {
      const text = readFileSync(resolve(file), 'utf8');
      expect(text).toMatch(/FROM node:22-alpine AS builder/);
      expect(text).not.toMatch(/FROM --platform=/);
      expect(text).toMatch(/timeout 20m npm run build/);
      expect(text).toMatch(/FROM nginx:alpine/);
      expect(text).toMatch(/COPY --from=builder \/app\/dist/);
    });
  }

  it('docker/Dockerfile.runtime embarque un dist déjà construit', () => {
    const text = readFileSync(resolve('docker/Dockerfile.runtime'), 'utf8');
    expect(text).toMatch(/FROM nginx:alpine/);
    expect(text).toMatch(/COPY dist \/usr\/share\/nginx\/html/);
    expect(text).toMatch(/COPY --chmod=755 docker\/docker-entrypoint.sh/);
    expect(text).not.toMatch(/npm run build/);
    expect(text).not.toMatch(/RUN chmod/);
  });

  it('docker/Dockerfile.ci compile sur BUILDPLATFORM puis copie dist dans nginx', () => {
    const text = readFileSync(resolve('docker/Dockerfile.ci'), 'utf8');
    expect(text).toMatch(/FROM --platform=\$BUILDPLATFORM node:22-alpine AS builder/);
    expect(text).toMatch(/timeout 20m npm run build/);
    expect(text).toMatch(/FROM nginx:alpine/);
    expect(text).toMatch(/COPY --from=builder \/app\/dist \/usr\/share\/nginx\/html/);
    expect(text).toMatch(/COPY --chmod=755 docker\/docker-entrypoint.sh/);
    expect(text).not.toMatch(/RUN chmod/);
  });

  it('le workflow Docker ne commit VERSION.json qu’après publication', () => {
    const workflow = readFileSync(resolve('.github/workflows/docker-publish-frontend.yml'), 'utf8');
    const buildJob = workflow.slice(workflow.indexOf('build-and-push:'));
    const commitIdx = buildJob.indexOf('Commit version update');
    const pushIdx = buildJob.indexOf('Build and push Docker image (attempt 1)');
    expect(commitIdx).toBeGreaterThan(-1);
    expect(pushIdx).toBeGreaterThan(-1);
    expect(commitIdx).toBeGreaterThan(pushIdx);
    expect(workflow).toMatch(/docker\/Dockerfile.ci/);
    expect(workflow).not.toMatch(/docker run/);
    expect(workflow).not.toMatch(/GITHUB_WORKSPACE}:\/app/);
    expect(workflow).toMatch(/Check Docker on the self-hosted runner/);
    expect(workflow).not.toMatch(/setup-node/);
    expect(workflow).not.toMatch(/command -v npm/);
    expect(workflow).toMatch(/git pull --rebase origin/);
    const fallback = readFileSync(resolve('.github/workflows/docker-publish-frontend-github.yml'), 'utf8');
    expect(fallback).toMatch(/docker\/Dockerfile.ci/);
    expect(fallback).not.toMatch(/docker run/);
    expect(fallback).not.toMatch(/setup-node/);
    expect(buildJob).toMatch(/timeout-minutes: 35/);
    expect(buildJob).toMatch(/APP_GIT_SHA=/);
    expect(buildJob).toMatch(/APP_BUILD_REF=/);
  });
});
