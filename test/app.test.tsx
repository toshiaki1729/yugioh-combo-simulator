import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from '../src/App';

const sourceUrl = 'https://github.com/example/app/tree/abc123';
const sourceLabel = '本アプリのソースコード（AGPL-3.0-or-later）';
const licenseLabel = '本アプリのライセンス: AGPL-3.0-or-later';

afterEach(() => vi.unstubAllEnvs());

function getFooter() {
  return within(screen.getByRole('contentinfo'));
}

describe('フッターのソースとライセンス', () => {
  it('HTTPS のソース URL があれば、そのリンクを表示する', () => {
    vi.stubEnv('VITE_SOURCE_URL', sourceUrl);
    render(<App />);
    expect(getFooter().getByRole('link', { name: sourceLabel })).toHaveAttribute('href', sourceUrl);
    expect(getFooter().queryByText(licenseLabel)).not.toBeInTheDocument();
  });

  // フッターには出典などのほかのリンクを足せるので、ソースへのリンクだけを名前で探す。
  it.each([undefined, '', 'javascript:alert(1)', 'http://example.com/source'])(
    'ソース URL が %s のときは、リンクの代わりにライセンスを表示する', value => {
      vi.stubEnv('VITE_SOURCE_URL', value);
      render(<App />);
      expect(getFooter().queryByRole('link', { name: sourceLabel })).not.toBeInTheDocument();
      expect(getFooter().getByText(licenseLabel)).toBeVisible();
    },
  );
});

describe('フッターの出典', () => {
  it('カードデータの出典へのリンクを表示する', () => {
    render(<App />);
    expect(getFooter().getByRole('link', { name: 'yaml-yugi' }))
      .toHaveAttribute('href', 'https://github.com/DawnbrandBots/yaml-yugi');
  });
});

describe('フッターのバージョン', () => {
  it.each(['v1.0.1', 'v1.2.3+15'])('バージョン %s を表示する', version => {
    vi.stubEnv('VITE_APP_VERSION', version);
    render(<App />);
    expect(getFooter().getByText(`バージョン: ${version}`)).toBeVisible();
  });

  it.each([undefined, '', '1.0.1', 'v1.0', 'v1.0.1-3-gabc', '<b>v1.0.1</b>'])(
    'バージョンが %s のときは表示しない', version => {
      vi.stubEnv('VITE_APP_VERSION', version);
      render(<App />);
      expect(screen.queryByText(/バージョン:/u)).not.toBeInTheDocument();
    },
  );
});
