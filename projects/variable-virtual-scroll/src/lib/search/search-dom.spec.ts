import { collectSegments, findRanges } from './search-dom';

function fragment(html: string): Node[] {
  const host = document.createElement('div');
  host.innerHTML = html;
  document.body.appendChild(host);
  return [...host.childNodes];
}

describe('search-dom', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('joins inline elements and splits at cells and blocks', () => {
    const nodes = fragment('<table><tr><td>ab<b>cd</b></td><td>ef</td></tr></table><p>gh</p>');
    expect(collectSegments(nodes).map((s) => s.text)).toEqual(['abcd', 'ef', 'gh']);
  });

  it('searches only the summary of a closed <details>', () => {
    const nodes = fragment('<details><summary>sum</summary>body</details><details open><summary>s2</summary>b2</details>');
    expect(collectSegments(nodes).map((s) => s.text)).toEqual(['sum', 's2', 'b2']);
  });

  it('skips hidden, ignored and placeholder elements', () => {
    const nodes = fragment(
      '<div>a<span hidden>x</span><span data-search-ignore>y</span><div class="dh-spacer">z</div>b</div>',
    );
    expect(collectSegments(nodes).map((s) => s.text)).toEqual(['ab']);
  });

  it('creates ranges across inline elements, not across cells', () => {
    const nodes = fragment('<table><tr><td>Lo<b>rem</b> x</td><td>lorem</td><td>lo</td><td>rem</td></tr></table>');
    const ranges = findRanges(nodes, 'lorem');
    expect(ranges.map((r) => r.toString())).toEqual(['Lorem', 'lorem']);
  });

  it('maps matches with collapsed whitespace back to the text nodes', () => {
    const nodes = fragment('<div>\n    foo\n      bar baz</div>');
    const [range] = findRanges(nodes, 'foo bar');
    expect(range.toString()).toBe('foo\n      bar');
  });

  it('returns matches in DOM order', () => {
    const nodes = fragment('<div>a1</div><div>b a2 a3</div>');
    expect(findRanges(nodes, 'a').map((r) => r.toString())).toEqual(['a', 'a', 'a']);
    expect(findRanges(nodes, 'a').length).toBe(3);
  });
});
