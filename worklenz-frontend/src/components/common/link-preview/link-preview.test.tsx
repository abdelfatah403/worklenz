import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';

const get = vi.hoisted(() => vi.fn());
vi.mock('@api/api-client', () => ({ default: { get } }));

import { LinkPreviewCard, LinkPreviewDraft } from './LinkPreviewCard';
import { getFirstLink } from './link-previews';

const preview = (title: string) => ({
  url: 'https://example.com/', title, description: 'About it', site_name: 'example.com',
  image_url: null, image_width: null, image_height: null,
});

describe('getFirstLink', () => {
  it('finds the first whole link in text or HTML', () => {
    expect(getFirstLink('see https://example.com/a?b=1&amp;c=2, then https://other.com')).toBe('https://example.com/a?b=1&c=2');
    expect(getFirstLink('<p><a href="https://example.com/x">here</a></p>')).toBe('https://example.com/x');
    expect(getFirstLink('شوف https://example.com.')).toBe('https://example.com');
  });

  it('skips text without a link, and one still being typed', () => {
    for (const text of ['', null, 'hello', 'https://', 'https://exam', 'http://localhost:3000/a']) {
      expect(getFirstLink(text)).toBeNull();
    }
  });
});

describe('link previews', () => {
  beforeEach(() => get.mockReset());

  it('shows the one that came with the message without asking', () => {
    render(<LinkPreviewCard url="https://example.com/1" known={preview('Known')} />);
    expect(screen.getByRole('link')).toHaveAttribute('href', 'https://example.com/1');
    expect(screen.getByText('Known')).toBeInTheDocument();
    expect(get).not.toHaveBeenCalled();
  });

  it('asks once for a new link, however often it is shown', async () => {
    get.mockResolvedValue({ data: { body: preview('Fetched') } });
    const { rerender } = render(<LinkPreviewDraft url="https://example.com/2" closeButton={null} />);
    expect(await screen.findByText('Fetched')).toBeInTheDocument();
    rerender(<LinkPreviewCard url="https://example.com/2" />);
    expect(screen.getByText('Fetched')).toBeInTheDocument();
    expect(get).toHaveBeenCalledTimes(1);
  });

  it('shows nothing for a page without a preview, or when asking fails', async () => {
    get.mockResolvedValueOnce({ data: { body: null } }).mockRejectedValueOnce(new Error('429'));
    const { container } = render(
      <>
        <LinkPreviewCard url="https://example.com/3" />
        <LinkPreviewCard url="https://example.com/4" />
      </>
    );
    await waitFor(() => expect(get).toHaveBeenCalledTimes(2));
    expect(container).toBeEmptyDOMElement();
  });
});
