export const SUPPORTED_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/plain',
];

export class UnsupportedFileTypeError extends Error {
  constructor(message: string = 'Unsupported file type') {
    super(message);
    this.name = 'UnsupportedFileTypeError';
  }
}

export class FileTooLargeError extends Error {
  constructor(message: string = 'File too large') {
    super(message);
    this.name = 'FileTooLargeError';
  }
}

export function validateUpload(
  file: { mimetype: string; size: number; buffer: Buffer },
  maxSizeBytes: number,
): void {
  // Check file size first
  if (file.size > maxSizeBytes) {
    throw new FileTooLargeError();
  }

  // Check MIME type against supported list
  if (!SUPPORTED_MIME_TYPES.includes(file.mimetype)) {
    throw new UnsupportedFileTypeError();
  }

  // Check magic bytes to verify file content matches claimed type
  const buffer = file.buffer;

  if (file.mimetype === 'application/pdf') {
    // PDF files start with %PDF
    if (!buffer.toString('utf8', 0, 4).startsWith('%PDF')) {
      throw new UnsupportedFileTypeError();
    }
  } else if (
    file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    // DOCX files are ZIP files starting with PK\x03\x04
    if (
      buffer.length < 4 ||
      buffer[0] !== 0x50 ||
      buffer[1] !== 0x4b ||
      buffer[2] !== 0x03 ||
      buffer[3] !== 0x04
    ) {
      throw new UnsupportedFileTypeError();
    }
  } else if (file.mimetype === 'text/plain') {
    // Plain text files should not contain null bytes in the first 1024 bytes
    // (a heuristic to detect binary files masquerading as text)
    const checkLength = Math.min(1024, buffer.length);
    for (let i = 0; i < checkLength; i++) {
      if (buffer[i] === 0x00) {
        throw new UnsupportedFileTypeError();
      }
    }
  }
}
