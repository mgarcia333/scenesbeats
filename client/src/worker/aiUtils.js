/**
 * Retries an async function with exponential backoff on transient failures.
 * Direct port of server/utils/aiUtils.js — no Node-specific behaviour to
 * change, works as-is under Workers.
 */
export const withRetry = async (fn, { retries = 3, delay = 1000, context = 'AI call' } = {}) => {
  let lastError;

  for (let i = 0; i <= retries; i++) {
    try {
      if (i > 0) console.log(`🔄 [${context}] Retry attempt ${i}/${retries}...`);
      return await fn();
    } catch (error) {
      lastError = error;

      const status = error.status;
      const isQuota = error.message?.includes('QUOTA') || error.message?.includes('429');
      const isTransient = status === 503 || status === 504 || status === 502 || status === 429 || isQuota;

      if (i === retries || !isTransient) throw error;

      const waitTime = delay * Math.pow(2, i);
      console.warn(`⚠️ [${context}] Failed with ${status || error.message}. Retrying in ${waitTime}ms...`);
      await new Promise((resolve) => setTimeout(resolve, waitTime));
    }
  }

  throw lastError;
};
