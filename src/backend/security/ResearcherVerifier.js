import { z } from 'zod';
import { SERVICES } from '@arl/shared';
import { ActionError } from '../core/errors.js';

export const researcherCode = z.string().trim().min(1).max(128);

export class ResearcherVerifier {
  constructor({ baseUrl, timeoutMs = 5000, fetchImpl = fetch }) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
    this.url = `${this.baseUrl}/v1/researchers/verify`;
    this.timeoutMs = timeoutMs;
    this.fetch = fetchImpl;
  }

  async verify(code, service) {
    code = researcherCode.parse(code);
    z.enum(SERVICES).parse(service);
    try {
      const response = await this.fetch(this.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, service }),
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('ARL API unavailable');
      const result = await response.json();
      if (result.valid === false) {
        throw new ActionError('researcher_not_permitted', 'Researcher Code is not permitted for this service.', 403);
      }
      if (result.valid !== true || result.reason !== null) throw new Error('Invalid API response');
      return code;
    } catch (error) {
      if (error instanceof ActionError) throw error;
      throw new ActionError('api_unavailable', 'ARL verification is unavailable; no action was authorized.', 503);
    }
  }

  // Audit identity for an already verified code. Only the register name is retained so alert
  // records can be attributed without storing the researcher code itself.
  async identify(code) {
    code = researcherCode.parse(code);
    try {
      const response = await this.fetch(`${this.baseUrl}/v1/researchers/${encodeURIComponent(code)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
        redirect: 'error',
      });
      if (!response.ok) throw new Error('ARL API unavailable');
      const researcher = await response.json();
      const name = typeof researcher?.name === 'string' ? researcher.name.trim().slice(0, 128) : '';
      if (!name) throw new Error('Invalid API response');
      return { code, name };
    } catch (error) {
      if (error instanceof ActionError) throw error;
      throw new ActionError('api_unavailable', 'ARL researcher lookup is unavailable; no action was authorized.', 503);
    }
  }
}
