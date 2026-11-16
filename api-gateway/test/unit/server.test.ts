import type { AddressInfo } from 'node:net';
import express from 'express';
import { describe, expect, it } from 'vitest';
import { startServer } from '../../src/server.js';

describe('startServer', () => {
  it('listens and applies the configured request timeout', async () => {
    let listening = false;
    const server = startServer(express(), { port: 0, requestTimeoutMs: 900_000 }, () => { listening = true; });
    try {
      await new Promise<void>((resolve) => server.once('listening', resolve));
      expect(listening).toBe(true);
      expect((server.address() as AddressInfo).port).toBeGreaterThan(0);
      expect(server.requestTimeout).toBe(900_000);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
