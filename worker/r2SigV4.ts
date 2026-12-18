/**
 * Pure Web Crypto AWS Signature Version 4 (SigV4) signer & client for Cloudflare R2.
 * Uses only standard Web APIs (crypto.subtle, fetch, TextEncoder) so it runs natively
 * in Cloudflare Workers without Node.js polyfills or @aws-sdk bundles.
 */

export interface R2Credentials {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucketName: string;
}

const R2_REGION = 'auto';
const R2_SERVICE = 's3';
const EMPTY_PAYLOAD_SHA256 =
  'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const ACCOUNT_ID_REGEX = /^[a-zA-Z0-9_-]{8,64}$/;
const BUCKET_NAME_REGEX = /^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/;

const textEncoder = new TextEncoder();

export function validateR2Credentials(creds: R2Credentials): boolean {
  return (
    ACCOUNT_ID_REGEX.test(creds.accountId) &&
    BUCKET_NAME_REGEX.test(creds.bucketName) &&
    creds.accessKeyId.length === 32 &&
    creds.secretAccessKey.length >= 16 &&
    creds.secretAccessKey.length <= 512
  );
}

/**
 * RFC 3986 URI encoding required by AWS SigV4 (encodes ! ' ( ) * as uppercase hex).
 */
export function awsUriEncode(value: string): string {
  return encodeURIComponent(value).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

function encodeCanonicalPath(bucketName: string, key: string): string {
  const encodedBucket = awsUriEncode(bucketName);
  const encodedKey = key
    .split('/')
    .map((segment) => awsUriEncode(segment))
    .join('/');
  return `/${encodedBucket}/${encodedKey}`;
}

function toHex(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

async function sha256Hex(data: string | ArrayBuffer | Uint8Array): Promise<string> {
  let bytes: BufferSource;
  if (typeof data === 'string') {
    bytes = textEncoder.encode(data);
  } else if (data instanceof Uint8Array) {
    bytes = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer;
  } else {
    bytes = data;
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return toHex(digest);
}

async function hmacSha256(
  key: Uint8Array | ArrayBuffer,
  message: string
): Promise<Uint8Array> {
  const rawKey =
    key instanceof Uint8Array
      ? (key.buffer.slice(key.byteOffset, key.byteOffset + key.byteLength) as ArrayBuffer)
      : key;
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    rawKey,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', cryptoKey, textEncoder.encode(message));
  return new Uint8Array(sig);
}

async function deriveSigningKey(
  secretAccessKey: string,
  dateStamp: string,
  region: string,
  service: string
): Promise<Uint8Array> {
  const kDate = await hmacSha256(textEncoder.encode(`AWS4${secretAccessKey}`), dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, service);
  return hmacSha256(kService, 'aws4_request');
}

function formatAmzDate(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const dateStamp = `${iso.slice(0, 4)}${iso.slice(5, 7)}${iso.slice(8, 10)}`;
  const timeStamp = `${iso.slice(11, 13)}${iso.slice(14, 16)}${iso.slice(17, 19)}`;
  return {
    amzDate: `${dateStamp}T${timeStamp}Z`,
    dateStamp
  };
}

function buildCanonicalQueryString(entries: Array<[string, string]>): string {
  const encoded = entries.map(([k, v]): [string, string] => [awsUriEncode(k), awsUriEncode(v)]);
  encoded.sort(([k1, v1], [k2, v2]) => {
    if (k1 < k2) return -1;
    if (k1 > k2) return 1;
    if (v1 < v2) return -1;
    if (v1 > v2) return 1;
    return 0;
  });
  return encoded.map(([k, v]) => `${k}=${v}`).join('&');
}

function buildCanonicalHeaders(headers: Record<string, string>): {
  canonicalHeaders: string;
  signedHeaders: string;
} {
  const normalized = Object.entries(headers)
    .map(([k, v]): [string, string] => [k.toLowerCase().trim(), v.trim().replace(/\s+/g, ' ')])
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  const canonicalHeaders = normalized.map(([k, v]) => `${k}:${v}\n`).join('');
  const signedHeaders = normalized.map(([k]) => k).join(';');
  return { canonicalHeaders, signedHeaders };
}

function getR2Host(accountId: string): string {
  return `${accountId}.r2.cloudflarestorage.com`;
}

/**
 * Generates an AWS SigV4 Presigned PUT URL for direct browser upload to Cloudflare R2.
 * Signs `content-type` and `host` to lock MIME type while omitting CRC32 checksum query params.
 */
export async function createR2PresignedPutUrl(params: {
  creds: R2Credentials;
  key: string;
  contentType: string;
  expiresInSeconds: number;
  now?: Date;
}): Promise<string> {
  const { creds, key, contentType, expiresInSeconds } = params;
  const host = getR2Host(creds.accountId);
  const canonicalUri = encodeCanonicalPath(creds.bucketName, key);
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const credentialScope = `${dateStamp}/${R2_REGION}/${R2_SERVICE}/aws4_request`;

  const { canonicalHeaders, signedHeaders } = buildCanonicalHeaders({
    'content-type': contentType,
    host
  });

  const queryEntries: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${creds.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(Math.max(1, Math.min(604800, Math.round(expiresInSeconds))))],
    ['X-Amz-SignedHeaders', signedHeaders]
  ];

  const canonicalQueryString = buildCanonicalQueryString(queryEntries);
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD'
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = await deriveSigningKey(
    creds.secretAccessKey,
    dateStamp,
    R2_REGION,
    R2_SERVICE
  );
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return `https://${host}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

/**
 * Generates an AWS SigV4 Presigned GET URL for temporary secure download/preview from R2.
 */
export async function createR2PresignedGetUrl(params: {
  creds: R2Credentials;
  key: string;
  contentDisposition?: string;
  expiresInSeconds: number;
  now?: Date;
}): Promise<string> {
  const { creds, key, contentDisposition, expiresInSeconds } = params;
  const host = getR2Host(creds.accountId);
  const canonicalUri = encodeCanonicalPath(creds.bucketName, key);
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const credentialScope = `${dateStamp}/${R2_REGION}/${R2_SERVICE}/aws4_request`;

  const { canonicalHeaders, signedHeaders } = buildCanonicalHeaders({ host });

  const queryEntries: Array<[string, string]> = [
    ['X-Amz-Algorithm', 'AWS4-HMAC-SHA256'],
    ['X-Amz-Credential', `${creds.accessKeyId}/${credentialScope}`],
    ['X-Amz-Date', amzDate],
    ['X-Amz-Expires', String(Math.max(1, Math.min(604800, Math.round(expiresInSeconds))))],
    ['X-Amz-SignedHeaders', signedHeaders]
  ];
  if (contentDisposition) {
    queryEntries.push(['response-content-disposition', contentDisposition]);
  }

  const canonicalQueryString = buildCanonicalQueryString(queryEntries);
  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    'UNSIGNED-PAYLOAD'
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = await deriveSigningKey(
    creds.secretAccessKey,
    dateStamp,
    R2_REGION,
    R2_SERVICE
  );
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  return `https://${host}${canonicalUri}?${canonicalQueryString}&X-Amz-Signature=${signature}`;
}

/**
 * Executes a SigV4-authenticated S3 API request (PUT, GET, DELETE) against Cloudflare R2.
 */
export async function r2SignedFetch(params: {
  creds: R2Credentials;
  method: 'GET' | 'PUT' | 'DELETE';
  key: string;
  body?: ArrayBuffer | Uint8Array;
  contentType?: string;
  now?: Date;
}): Promise<Response> {
  const { creds, method, key, body, contentType } = params;
  const host = getR2Host(creds.accountId);
  const canonicalUri = encodeCanonicalPath(creds.bucketName, key);
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const credentialScope = `${dateStamp}/${R2_REGION}/${R2_SERVICE}/aws4_request`;

  const payloadHash =
    body && body.byteLength > 0 ? await sha256Hex(body) : EMPTY_PAYLOAD_SHA256;

  const headersToSign: Record<string, string> = {
    host,
    'x-amz-content-sha256': payloadHash,
    'x-amz-date': amzDate
  };
  if (contentType && method === 'PUT') {
    headersToSign['content-type'] = contentType;
  }

  const { canonicalHeaders, signedHeaders } = buildCanonicalHeaders(headersToSign);
  const canonicalRequest = [
    method,
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = await deriveSigningKey(
    creds.secretAccessKey,
    dateStamp,
    R2_REGION,
    R2_SERVICE
  );
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders = new Headers();
  fetchHeaders.set('Authorization', authorization);
  fetchHeaders.set('x-amz-date', amzDate);
  fetchHeaders.set('x-amz-content-sha256', payloadHash);
  if (contentType && method === 'PUT') {
    fetchHeaders.set('Content-Type', contentType);
  }

  let requestBody: ArrayBuffer | undefined;
  if (method === 'PUT' && body) {
    requestBody =
      body instanceof Uint8Array
        ? (body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer)
        : body;
  }

  return fetch(`https://${host}${canonicalUri}`, {
    method,
    headers: fetchHeaders,
    body: requestBody
  });
}

function sanitizeMetaKey(rawKey: string): string {
  return rawKey
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, '')
    .slice(0, 64);
}

function sanitizeAsciiHeaderValue(rawValue: string): string {
  // Keep only safe printable ASCII (0x20-0x7E) and strip CR/LF to prevent header injection
  return rawValue
    .replace(/[\r\n]/g, ' ')
    .replace(/[^\x20-\x7E]/g, '')
    .trim()
    .slice(0, 256);
}

/**
 * Executes a server-side S3 CopyObject request inside Cloudflare R2 using SigV4,
 * attaching custom metadata (`x-amz-meta-*`) via `x-amz-metadata-directive: REPLACE`.
 */
export async function r2SignedCopyObject(params: {
  creds: R2Credentials;
  sourceKey: string;
  destinationKey: string;
  contentType?: string;
  metadata?: Record<string, string>;
  now?: Date;
}): Promise<Response> {
  const { creds, sourceKey, destinationKey, contentType, metadata } = params;
  const host = getR2Host(creds.accountId);
  const canonicalUri = encodeCanonicalPath(creds.bucketName, destinationKey);
  const copySource = encodeCanonicalPath(creds.bucketName, sourceKey);
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const credentialScope = `${dateStamp}/${R2_REGION}/${R2_SERVICE}/aws4_request`;

  const headersToSign: Record<string, string> = {
    host,
    'x-amz-content-sha256': EMPTY_PAYLOAD_SHA256,
    'x-amz-copy-source': copySource,
    'x-amz-date': amzDate,
    'x-amz-metadata-directive': 'REPLACE'
  };

  if (contentType) {
    const safeContentType = sanitizeAsciiHeaderValue(contentType);
    if (safeContentType) {
      headersToSign['content-type'] = safeContentType;
    }
  }

  const normalizedMetaEntries: Array<[string, string]> = [];
  if (metadata) {
    for (const [rawKey, rawVal] of Object.entries(metadata)) {
      const cleanKey = sanitizeMetaKey(rawKey);
      const cleanVal = sanitizeAsciiHeaderValue(rawVal);
      if (cleanKey && cleanVal) {
        const headerName = `x-amz-meta-${cleanKey}`;
        headersToSign[headerName] = cleanVal;
        normalizedMetaEntries.push([headerName, cleanVal]);
      }
    }
  }

  const { canonicalHeaders, signedHeaders } = buildCanonicalHeaders(headersToSign);
  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    EMPTY_PAYLOAD_SHA256
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = await deriveSigningKey(
    creds.secretAccessKey,
    dateStamp,
    R2_REGION,
    R2_SERVICE
  );
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders = new Headers();
  fetchHeaders.set('Authorization', authorization);
  fetchHeaders.set('x-amz-date', amzDate);
  fetchHeaders.set('x-amz-content-sha256', EMPTY_PAYLOAD_SHA256);
  fetchHeaders.set('x-amz-copy-source', copySource);
  fetchHeaders.set('x-amz-metadata-directive', 'REPLACE');
  if (headersToSign['content-type']) {
    fetchHeaders.set('Content-Type', headersToSign['content-type']);
  }
  for (const [headerName, headerVal] of normalizedMetaEntries) {
    fetchHeaders.set(headerName, headerVal);
  }

  return fetch(`https://${host}${canonicalUri}`, {
    method: 'PUT',
    headers: fetchHeaders
  });
}

export interface R2ListedObject {
  key: string;
  size: number;
  lastModified: string;
}

export interface R2ListObjectsResult {
  objects: R2ListedObject[];
  isTruncated: boolean;
  nextContinuationToken?: string;
}

function decodeXmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

function extractXmlTag(block: string, tagName: string): string {
  const match = block.match(new RegExp(`<${tagName}>([\\s\\S]*?)</${tagName}>`, 'i'));
  return match ? decodeXmlEntities(match[1].trim()) : '';
}

function parseListObjectsV2Xml(xmlText: string): R2ListObjectsResult {
  const objects: R2ListedObject[] = [];
  const contentsRegex = /<Contents>([\s\S]*?)<\/Contents>/gi;
  let match: RegExpExecArray | null;
  while ((match = contentsRegex.exec(xmlText)) !== null) {
    const block = match[1];
    const key = extractXmlTag(block, 'Key');
    if (!key) continue;
    const sizeRaw = extractXmlTag(block, 'Size');
    const size = Number(sizeRaw);
    const lastModified = extractXmlTag(block, 'LastModified');
    objects.push({
      key,
      size: Number.isFinite(size) && size >= 0 ? size : 0,
      lastModified
    });
  }

  const isTruncated = extractXmlTag(xmlText, 'IsTruncated').toLowerCase() === 'true';
  const nextToken = extractXmlTag(xmlText, 'NextContinuationToken');

  return {
    objects,
    isTruncated,
    nextContinuationToken: nextToken || undefined
  };
}

/**
 * Executes a SigV4-authenticated S3 ListObjectsV2 request against Cloudflare R2.
 */
export async function r2SignedListObjectsV2(params: {
  creds: R2Credentials;
  prefix: string;
  continuationToken?: string;
  maxKeys?: number;
  now?: Date;
}): Promise<{ ok: boolean; status: number; result?: R2ListObjectsResult }> {
  const { creds, prefix, continuationToken } = params;
  const maxKeys = Math.max(1, Math.min(1000, Math.round(params.maxKeys ?? 1000)));
  const host = getR2Host(creds.accountId);
  const canonicalUri = `/${awsUriEncode(creds.bucketName)}`;
  const { amzDate, dateStamp } = formatAmzDate(params.now ?? new Date());
  const credentialScope = `${dateStamp}/${R2_REGION}/${R2_SERVICE}/aws4_request`;

  const queryEntries: Array<[string, string]> = [
    ['list-type', '2'],
    ['max-keys', String(maxKeys)],
    ['prefix', prefix]
  ];
  if (continuationToken) {
    queryEntries.push(['continuation-token', continuationToken]);
  }
  const canonicalQueryString = buildCanonicalQueryString(queryEntries);

  const headersToSign: Record<string, string> = {
    host,
    'x-amz-content-sha256': EMPTY_PAYLOAD_SHA256,
    'x-amz-date': amzDate
  };
  const { canonicalHeaders, signedHeaders } = buildCanonicalHeaders(headersToSign);
  const canonicalRequest = [
    'GET',
    canonicalUri,
    canonicalQueryString,
    canonicalHeaders,
    signedHeaders,
    EMPTY_PAYLOAD_SHA256
  ].join('\n');

  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest)
  ].join('\n');

  const signingKey = await deriveSigningKey(
    creds.secretAccessKey,
    dateStamp,
    R2_REGION,
    R2_SERVICE
  );
  const signature = toHex(await hmacSha256(signingKey, stringToSign));

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${creds.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const fetchHeaders = new Headers();
  fetchHeaders.set('Authorization', authorization);
  fetchHeaders.set('x-amz-date', amzDate);
  fetchHeaders.set('x-amz-content-sha256', EMPTY_PAYLOAD_SHA256);

  const res = await fetch(`https://${host}${canonicalUri}?${canonicalQueryString}`, {
    method: 'GET',
    headers: fetchHeaders
  });

  if (!res.ok) {
    return { ok: false, status: res.status };
  }

  const xmlText = await res.text();
  return {
    ok: true,
    status: res.status,
    result: parseListObjectsV2Xml(xmlText)
  };
}
