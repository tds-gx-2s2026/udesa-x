import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');
describe('ephemeral Redis deployment contract', () => {
  it('does not persist quotas and stays within its own Deployment', () => {
    const manifest = read('../assistant-redis/k8s/deployment.template.yaml');
    expect(manifest).toContain('kind: Deployment');
    expect(manifest).toMatch(/type: Recreate/);
    expect(manifest).not.toMatch(/PersistentVolumeClaim|volumeClaimTemplates|storageClassName/);
    expect(manifest).toMatch(/--appendonly\s+- "no"/);
    expect(manifest).toMatch(/--save\s+- ""/);
    expect(manifest).toContain('namespace: tds-group-2');
  });
  it('runs push CI for every main commit, including documentation-only merges', () => {
    const workflow = read('../.github/workflows/api-gateway-ci.yml');
    const push = workflow.slice(workflow.indexOf('  push:'), workflow.indexOf('\npermissions:'));
    expect(push).toContain('branches: [main]');
    expect(push).not.toMatch(/paths(?:-ignore)?:/);
  });
  it('requires main and exact successful CI before rendering or accessing AWS', () => {
    const workflow = read('../.github/workflows/assistant-redis-deploy.yml');
    expect(workflow).toContain("github.ref == 'refs/heads/main'");
    expect(workflow).toContain('r.head_sha === context.sha');
    expect(workflow).toContain("latest.conclusion !== 'success'");
    expect(workflow.indexOf('Require successful CI')).toBeLessThan(workflow.indexOf('Render manifests'));
    const applies = [...workflow.matchAll(/kubectl apply -f (.+)/g)].map((m) => m[1]);
    expect(applies).toEqual(['"$RUNNER_TEMP/redis-secret.yaml"', 'assistant-redis/k8s/service.yaml', '"$RUNNER_TEMP/redis-deployment.yaml"']);
  });
});
