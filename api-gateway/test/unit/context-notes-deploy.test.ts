import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
const base = { JWT_SECRET: 'x'.repeat(32), INTERNAL_API_KEY: 'test' };
const verifyOn = { ...base, ASSISTANT_ENABLED: 'true', ASSISTANT_VERIFY_ENABLED: 'true', ASSISTANT_REDIS_URL: 'redis://localhost' };
describe('context notes flag', () => {
  it('defaults to false and accepts only true or false', () => {
    expect(loadConfig(verifyOn).assistant?.notes).toBe(false);
    expect(loadConfig({ ...verifyOn, ASSISTANT_NOTES_ENABLED: 'true' }).assistant?.notes).toBe(true);
    expect(() => loadConfig({ ...verifyOn, ASSISTANT_NOTES_ENABLED: 'yes' })).toThrow('ASSISTANT_NOTES_ENABLED must be true or false');
  });
  it('requires verification to be enabled', () => {
    expect(() => loadConfig({ ...verifyOn, ASSISTANT_VERIFY_ENABLED: 'false', ASSISTANT_NOTES_ENABLED: 'true' })).toThrow('ASSISTANT_NOTES_ENABLED requires ASSISTANT_VERIFY_ENABLED=true');
    expect(() => loadConfig({ ...base, ASSISTANT_NOTES_ENABLED: 'true' })).toThrow('requires ASSISTANT_VERIFY_ENABLED');
  });
  it('is wired from the repo variable to the pod, off by default', () => {
    const workflow = read('../.github/workflows/api-gateway-deploy.yml');
    expect(workflow).toContain("ASSISTANT_NOTES_ENABLED: ${{ vars.ASSISTANT_NOTES_ENABLED || 'false' }}");
    expect(workflow).toMatch(/envsubst '[^']*\$\{ASSISTANT_NOTES_ENABLED\}[^']*'/);
    expect(read('k8s/secret.template.yaml')).toContain('assistant-notes-enabled: "${ASSISTANT_NOTES_ENABLED}"');
    expect(read('k8s/deployment.yaml')).toMatch(/- name: ASSISTANT_NOTES_ENABLED\s+valueFrom:\s+secretKeyRef:\s+name: api-gateway-secret\s+key: assistant-notes-enabled\s+optional: true/);
  });
});
