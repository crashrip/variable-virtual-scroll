import { FlowSpacers, SPACER_CHUNK, spacerKindFor } from './flow-spacers';

describe('spacerKindFor', () => {
  afterEach(() => (document.body.innerHTML = ''));

  const el = (html: string): Element => {
    const host = document.createElement('div');
    host.innerHTML = html;
    document.body.appendChild(host);
    return host.firstElementChild!;
  };

  it('uses rows in a tbody and list items in lists', () => {
    expect(spacerKindFor(el('<table><tbody></tbody></table>').querySelector('tbody')!)).toBe('tr');
    expect(spacerKindFor(el('<ul></ul>'))).toBe('li');
    expect(spacerKindFor(el('<div></div>'))).toBe('div');
  });

  it('uses no placeholders in flex and grid containers', () => {
    expect(spacerKindFor(el('<div style="display: flex"></div>'))).toBeNull();
    expect(spacerKindFor(el('<div style="display: grid"></div>'))).toBeNull();
  });
});

describe('FlowSpacers', () => {
  afterEach(() => (document.body.innerHTML = ''));

  it('puts the placeholders right around the rendered items, not before other content', () => {
    const list = document.createElement('div');
    list.innerHTML = '<h2>header</h2><p>a</p><p>b</p>';
    const anchor = document.createComment('cdkVirtualFor');
    list.appendChild(anchor);
    list.appendChild(document.createElement('footer'));
    document.body.appendChild(list);
    const first = list.querySelector('p')!;
    const spacers = new FlowSpacers();

    spacers.write('div', first, anchor, SPACER_CHUNK * 2 + 10, 50);

    const tags = [...list.childNodes].map((n) =>
      n.nodeType === 8 ? '#anchor' : (n as Element).className || (n as Element).tagName,
    );
    expect(tags).toEqual(['H2', 'dh-spacer', 'dh-spacer', 'dh-spacer', 'P', 'P', '#anchor', 'dh-spacer', 'FOOTER']);
    const heights = [...list.querySelectorAll<HTMLElement>('.dh-spacer')].map((s) => s.style.height);
    expect(heights).toEqual([`${SPACER_CHUNK}px`, `${SPACER_CHUNK}px`, '10px', '50px']);
    expect(spacers.topHeightInDom).toBe(SPACER_CHUNK * 2 + 10);

    // Fewer chunks later; nothing else moves.
    spacers.write('div', first, anchor, 5, 0);
    expect(list.querySelectorAll('.dh-spacer').length).toBe(2);
    expect(list.firstElementChild!.tagName).toBe('H2');
    spacers.remove();
    expect(list.querySelectorAll('.dh-spacer').length).toBe(0);
  });

  it('creates list items in lists', () => {
    const list = document.createElement('ul');
    const anchor = document.createComment('');
    list.appendChild(anchor);
    document.body.appendChild(list);
    new FlowSpacers().write('li', anchor, anchor, 10, 10);
    const items = list.querySelectorAll('li.dh-spacer');
    expect(items.length).toBe(2);
    expect(items[0].getAttribute('role')).toBe('presentation');
    expect(items[0].getAttribute('aria-hidden')).toBe('true');
  });
});
