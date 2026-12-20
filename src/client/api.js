/**
 * Boardly API client.
 *
 * A tiny `fetch` wrapper for the JSON API under `/api`. Every request is
 * relative to the current origin, and every non-2xx response is turned into
 * an `ApiError` whose message is the server's human-readable `{ error }`
 * string (with a sensible fallback when the server did not send JSON), so the
 * UI can show errors verbatim in toasts and modal error slots.
 *
 *   import { api } from './api.js';
 *   const board = await api.get('/api/boards/1');
 *   await api.patch('/api/items/3', { title: 'New title' });
 *   await api.post('/api/boards/1/items', payload);
 *   await api.delete('/api/items/3');
 */

export class ApiError extends Error {
  /**
   * @param {string} message  Human readable message safe to show in the UI.
   * @param {number} status   HTTP status (0 when the request never reached the server).
   * @param {any}    data     Parsed JSON body when there was one.
   */
  constructor(message, status = 0, data = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

const NETWORK_ERROR_MESSAGE =
  'Unable to reach the Boardly server. Check that it is running and try again.';
const BAD_RESPONSE_MESSAGE =
  'The server returned an unexpected response. Please try again.';
const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.';

/** Turn `status` + `statusText` into a readable fallback. */
function statusMessage(status, statusText) {
  const text = String(statusText || '').trim();
  if (status && text) return `${text} (HTTP ${status})`;
  if (status) return `Request failed (HTTP ${status})`;
  return GENERIC_ERROR_MESSAGE;
}

/**
 * Extract the most useful human-readable message from a response body.
 * Preference: `{ error }` → `{ message }` → plain text → HTTP status text.
 */
export function extractErrorMessage(data, status = 0, statusText = '') {
  if (data && typeof data === 'object') {
    if (typeof data.error === 'string' && data.error.trim()) return data.error.trim();
    if (typeof data.message === 'string' && data.message.trim()) return data.message.trim();
    return statusMessage(status, statusText);
  }
  if (typeof data === 'string') {
    const text = data.trim();
    // Do not surface raw HTML error pages (Express defaults, proxies, ...).
    if (text && !/^</.test(text) && text.length <= 300) return text;
  }
  return statusMessage(status, statusText);
}

/**
 * Normalise any thrown value into a message the UI can display.
 * @param {unknown} error
 * @param {string}  [fallback]
 */
export function toErrorMessage(error, fallback = GENERIC_ERROR_MESSAGE) {
  if (error && typeof error === 'object' && typeof error.message === 'string' && error.message.trim()) {
    return error.message.trim();
  }
  if (typeof error === 'string' && error.trim()) return error.trim();
  return fallback;
}

/**
 * Perform a JSON request against the Boardly API.
 *
 * @param {string} path  Relative path, e.g. `/api/boards/1`.
 * @param {{ method?: string, body?: any, headers?: Record<string,string>, signal?: AbortSignal }} [options]
 * @returns {Promise<any>} Parsed JSON body (or `null` for an empty 2xx body).
 * @throws {ApiError} on network failures, non-2xx responses and unparseable 2xx bodies.
 */
export async function apiRequest(path, options = {}) {
  const { method = 'GET', body, headers = {}, signal } = options || {};
  const finalHeaders = { Accept: 'application/json', ...headers };
  const init = { method, headers: finalHeaders };
  if (signal) init.signal = signal;
  if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    init.body = JSON.stringify(body);
  }

  let response;
  try {
    response = await fetch(path, init);
  } catch (error) {
    // Abort errors are deliberate (caller cancelled the request): rethrow as-is.
    if (error && (error.name === 'AbortError' || error.name === 'TimeoutError')) throw error;
    throw new ApiError(NETWORK_ERROR_MESSAGE, 0, null);
  }

  let raw = '';
  try {
    raw = await response.text();
  } catch {
    raw = '';
  }

  let data = null;
  let parsed = false;
  if (raw) {
    try {
      data = JSON.parse(raw);
      parsed = true;
    } catch {
      data = null;
      parsed = false;
    }
  }

  if (!response.ok) {
    let message;
    if (parsed) {
      message = extractErrorMessage(data, response.status, response.statusText);
    } else {
      // Plain-text error bodies are used as-is when they are short; HTML pages
      // and empty bodies fall back to the HTTP status line.
      const text = raw.trim();
      const usable = text && !/^</.test(text) && text.length <= 300;
      message = usable ? text : statusMessage(response.status, response.statusText);
    }
    throw new ApiError(message, response.status, data);
  }

  // A successful response that is not JSON means the server/proxy misbehaved
  // (e.g. an HTML page returned with 200). Surface it instead of failing later.
  if (raw && !parsed) throw new ApiError(BAD_RESPONSE_MESSAGE, response.status, null);
  return data;
}

/** Convenience verbs for the Boardly API. */
export const api = {
  get: (path, options) => apiRequest(path, { ...options, method: 'GET' }),
  post: (path, body, options) => apiRequest(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => apiRequest(path, { ...options, method: 'PATCH', body }),
  delete: (path, options) => apiRequest(path, { ...options, method: 'DELETE' }),
};

export default api;
