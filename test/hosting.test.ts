import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const firebase = JSON.parse(readFileSync('firebase.json', 'utf8')) as {
  hosting: {
    public: string;
    rewrites: { source: string; destination: string }[];
    headers: { source: string; headers: { key: string; value: string }[] }[];
  };
};
const workflow = readFileSync('.github/workflows/deploy.yml', 'utf8');

function readCacheControl(source: string) {
  return firebase.hosting.headers.find(row => row.source === source)?.headers
    .find(header => header.key === 'Cache-Control')?.value;
}

describe('Firebase Hosting の設定', () => {
  it('serves the built files as a single-page app', () => {
    expect(firebase.hosting.public).toBe('dist');
    expect(firebase.hosting.rewrites).toEqual([{ source: '**', destination: '/index.html' }]);
  });

  it('caches only the hashed assets for long, and revalidates the page and the card data', () => {
    expect(readCacheControl('/assets/**')).toBe('public, max-age=31536000, immutable');
    expect(readCacheControl('/')).toBe('no-cache');
    expect(readCacheControl('**/*.@(html|json)')).toBe('no-cache');
  });
});

describe('公開のワークフロー', () => {
  it('runs only on master pushes and manual runs, never on pull requests', () => {
    expect(workflow).toMatch(/on:\n {2}push:\n {4}branches: \["master"\]\n {2}workflow_dispatch:\n\n/u);
    expect(workflow).not.toMatch(/pull_request/u);
    expect(workflow).toContain("if: github.ref == 'refs/heads/master'");
  });

  it('keeps the token read-only and the key in the master-only environment', () => {
    expect(workflow).toMatch(/permissions:\n {2}contents: read\n/u);
    expect(workflow).toContain('environment: firebase-hosting');
    expect(workflow.match(/secrets\.\w+/gu)).toEqual(['secrets.FIREBASE_SERVICE_ACCOUNT']);
  });

  it('pins the deploy action by a full commit SHA and deploys to the live channel', () => {
    expect(workflow).toMatch(/uses: FirebaseExtended\/action-hosting-deploy@[0-9a-f]{40}\n/u);
    expect(workflow).toContain('channelId: live');
  });

  it('tests, checks the style, builds with the source link to the commit, then scans', () => {
    const steps = ['run: npm ci', 'run: npm test', 'run: npm run lint:style', 'run: npm run build',
      'run: npm run scan:secrets', 'uses: FirebaseExtended/action-hosting-deploy@'];
    const positions = steps.map(step => workflow.indexOf(step));
    expect(positions.every(position => position >= 0)).toBe(true);
    expect(positions).toEqual([...positions].sort((left, right) => left - right));
    expect(workflow).toContain(
      'VITE_SOURCE_URL: https://github.com/${{ github.repository }}/tree/${{ github.sha }}');
    for (const name of ['API_KEY', 'AUTH_DOMAIN', 'PROJECT_ID', 'APP_ID']) {
      expect(workflow).toContain(`VITE_FIREBASE_${name}: \${{ vars.VITE_FIREBASE_${name} }}`);
    }
  });
});
