import { describe, expect, it } from 'vitest';
import { decodeBase64Image, isAllowedLogoUrl, sniffImage } from './groupLogo.js';

const png = Buffer.concat([Buffer.from([0x89]), Buffer.from('PNG\r\n\x1a\n'), Buffer.alloc(8)]);
const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(12)]);
const webp = Buffer.concat([
  Buffer.from('RIFF'),
  Buffer.alloc(4),
  Buffer.from('WEBP'),
  Buffer.alloc(8),
]);

describe('sniffImage (checked by the bytes, not the claimed type)', () => {
  it('knows PNG, JPEG and WebP', () => {
    expect(sniffImage(png)).toBe('image/png');
    expect(sniffImage(jpeg)).toBe('image/jpeg');
    expect(sniffImage(webp)).toBe('image/webp');
  });
  it('refuses SVG, HTML, GIF and junk', () => {
    expect(sniffImage(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBeNull();
    expect(sniffImage(Buffer.from('<html><script>alert(1)</script></html>'))).toBeNull();
    expect(sniffImage(Buffer.from('GIF89a......'))).toBeNull();
    expect(sniffImage(Buffer.alloc(4))).toBeNull();
    expect(sniffImage(null)).toBeNull();
  });
});

describe('isAllowedLogoUrl', () => {
  it('only takes https links on Instagram’s picture CDN', () => {
    expect(isAllowedLogoUrl('https://scontent-bom1-1.cdninstagram.com/v/t51/pic.jpg?x=1')).toBe(
      true,
    );
    expect(isAllowedLogoUrl('https://scontent.xx.fbcdn.net/v/pic.jpg')).toBe(true);
    expect(isAllowedLogoUrl('http://scontent.cdninstagram.com/pic.jpg')).toBe(false);
    expect(isAllowedLogoUrl('https://evil.example.com/cdninstagram.com')).toBe(false);
    expect(isAllowedLogoUrl('https://cdninstagram.com.evil.example.com/p.jpg')).toBe(false);
    expect(isAllowedLogoUrl('https://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isAllowedLogoUrl('not a url')).toBe(false);
  });
});

describe('decodeBase64Image', () => {
  it('reads a data URL or bare base64, and returns nothing for junk', () => {
    const b64 = png.toString('base64');
    expect(decodeBase64Image(`data:image/png;base64,${b64}`).equals(png)).toBe(true);
    expect(decodeBase64Image(b64).equals(png)).toBe(true);
    expect(decodeBase64Image('<script>').length).toBe(0);
  });
});
