const zlib = require("zlib");

const COMPRESSIBLE_RE = /^(text\/|application\/(json|javascript|ecmascript|xml|xhtml\+xml)|image\/svg\+xml)/i;
const MIN_COMPRESS_BYTES = 512;

function shouldCompress(contentType, bodyLength) {
  if (!contentType || bodyLength < MIN_COMPRESS_BYTES) return false;
  return COMPRESSIBLE_RE.test(String(contentType));
}

function createCompressionMiddleware() {
  return function compressionMiddleware(req, res, next) {
    if (req.method === "HEAD" || req.method === "OPTIONS") {
      return next();
    }

    const acceptEncoding = String(req.headers["accept-encoding"] || "").toLowerCase();
    // Prefer gzip so all Node HTTP clients (including supertest) and browsers decode seamlessly;
    // Vercel's CDN edge re-encodes to Brotli automatically when clients support it.
    const encoding = acceptEncoding.includes("gzip")
      ? "gzip"
      : acceptEncoding.includes("br")
        ? "br"
        : "";
    if (!encoding) {
      return next();
    }

    const origSend = res.send.bind(res);
    const origJson = res.json.bind(res);

    function sendCompressed(payload) {
      if (res.headersSent || res.statusCode === 204 || res.statusCode === 304 || res.getHeader("Content-Encoding")) {
        return origSend(payload);
      }

      const buf = Buffer.isBuffer(payload)
        ? payload
        : typeof payload === "string"
          ? Buffer.from(payload, "utf8")
          : null;
      if (!buf) {
        return origSend(payload);
      }

      if (!res.getHeader("Content-Type") && typeof payload === "string") {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
      }

      const contentType = res.getHeader("Content-Type");
      if (!shouldCompress(contentType, buf.length)) {
        return origSend(payload);
      }

      const compressed =
        encoding === "br"
          ? zlib.brotliCompressSync(buf, {
              params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 4 }
            })
          : zlib.gzipSync(buf, { level: 6 });

      res.setHeader("Content-Encoding", encoding);
      res.setHeader("Vary", "Accept-Encoding");
      res.removeHeader("Content-Length");
      return origSend(compressed);
    }

    res.json = function compressedJson(data) {
      if (!res.getHeader("Content-Type")) {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
      }
      if (res.headersSent || res.statusCode === 204 || res.statusCode === 304) {
        return origJson(data);
      }
      return sendCompressed(JSON.stringify(data));
    };

    res.send = function compressedSend(body) {
      if (typeof body === "object" && !Buffer.isBuffer(body) && body !== null) {
        return res.json(body);
      }
      return sendCompressed(body);
    };

    return next();
  };
}

module.exports = {
  createCompressionMiddleware
};
