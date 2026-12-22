import {
  validateUpload,
  FileTooLargeError,
  UnsupportedFileTypeError,
} from './document.upload-validation';

test('accepts a real PDF', () => {
  const buf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(10)]);
  expect(() =>
    validateUpload({ mimetype: 'application/pdf', size: buf.length, buffer: buf }, 1000),
  ).not.toThrow();
});

test('rejects a file over the size limit', () => {
  const buf = Buffer.from('%PDF-1.4');
  expect(() =>
    validateUpload({ mimetype: 'application/pdf', size: 2000, buffer: buf }, 1000),
  ).toThrow(FileTooLargeError);
});

test('rejects an unsupported mimetype', () => {
  const buf = Buffer.from('MZ'); // .exe signature
  expect(() =>
    validateUpload({ mimetype: 'application/x-msdownload', size: 2, buffer: buf }, 1000),
  ).toThrow(UnsupportedFileTypeError);
});

test('rejects a file claiming to be a PDF whose content is not', () => {
  const buf = Buffer.from('definitely not a pdf');
  expect(() =>
    validateUpload({ mimetype: 'application/pdf', size: buf.length, buffer: buf }, 1000),
  ).toThrow(UnsupportedFileTypeError);
});

test('rejects a .txt upload containing a null byte (binary masquerading as text)', () => {
  const buf = Buffer.from([0x68, 0x69, 0x00, 0x21]);
  expect(() =>
    validateUpload({ mimetype: 'text/plain', size: buf.length, buffer: buf }, 1000),
  ).toThrow(UnsupportedFileTypeError);
});
