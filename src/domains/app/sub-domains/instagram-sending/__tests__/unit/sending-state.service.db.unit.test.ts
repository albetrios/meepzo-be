import { beforeEach, describe, expect, it } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import {
  SEND_FENCE_SETTINGS_VERSION,
  SENDING_MINIMUM_COMPATIBLE_SETTINGS_VERSION,
  SENDING_SETTINGS_VERSION,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import {
  readSendingSettingsVersions,
  SendingStateService,
} from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';

/**
 * The global sending row in the database (feat-instagram-dm-sending routes-final § 6 SN7, P16, P95,
 * S13; AC-17.21): created once and never overwritten, the versions only go up, the app-level usage
 * keeps the newer reading, and a server whose environment id differs — a restored copy — may not
 * send.
 */
describe('SendingStateService (database)', () => {
  const service = new SendingStateService();

  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('creates the row with the environment id once, and never overwrites it', async () => {
    const isFenced = env.SEND_FENCE_ENABLED;
    try {
      env.SEND_FENCE_ENABLED = false;
      const first = await service.ensureSendingState({ environmentId: 'production' });
      expect(first.created).toBe(true);
      // The flag off: today's versions.
      expect(first.state).toMatchObject({
        environment_id: 'production',
        settings_version: '1',
        minimum_compatible_settings_version: '1',
      });
    } finally {
      env.SEND_FENCE_ENABLED = isFenced;
    }
    const again = await service.ensureSendingState({ environmentId: 'restored-copy' });
    expect(again.created).toBe(false);
    expect(again.state?.environment_id).toBe('production');
  });

  it('raises the versions only upward and lets the rollback set the minimum', async () => {
    await service.ensureSendingState({ environmentId: 'production' });
    await operatorQuery`
      UPDATE app.sending_states SET settings_version = '5', minimum_compatible_settings_version = '4'`;
    const kept = await service.ensureSendingState({ environmentId: 'production' });
    expect(kept.state).toMatchObject({
      settings_version: '5',
      minimum_compatible_settings_version: '4',
    });
    const lowered = await service.setMinimumCompatibleSettingsVersion('1');
    expect(lowered?.minimum_compatible_settings_version).toBe('1');
  });

  it('the fenced send is an incompatible release: once a fenced server wrote its version, a server without the fence takes no ticket until the rollback lowers the minimum (fix-dm-engine-hardening SN12)', async () => {
    const { SEND_FENCE_ENABLED: isFenced, SENDING_ENABLED: enabled } = env;
    const { SENDING_ENVIRONMENT_ID: environmentId } = env;
    const inLine = { readClockSkewMilliseconds: () => 0 };
    try {
      env.SENDING_ENABLED = true;
      env.SENDING_ENVIRONMENT_ID = 'production';
      // An older server (the flag off = today's version 1) writes and sends.
      env.SEND_FENCE_ENABLED = false;
      await service.ensureSendingState({ environmentId: 'production' });
      expect(await new SendingStateService(inLine).mayTakeTickets()).toBe(true);

      // A fenced server's release raises both versions to the fenced send's.
      env.SEND_FENCE_ENABLED = true;
      expect(readSendingSettingsVersions()).toEqual({
        settingsVersion: SEND_FENCE_SETTINGS_VERSION,
        minimumCompatibleSettingsVersion: SEND_FENCE_SETTINGS_VERSION,
      });
      const raised = await service.ensureSendingState({ environmentId: 'production' });
      expect(raised.state).toMatchObject({
        settings_version: SEND_FENCE_SETTINGS_VERSION,
        minimum_compatible_settings_version: SEND_FENCE_SETTINGS_VERSION,
      });
      expect(await new SendingStateService(inLine).mayTakeTickets()).toBe(true);

      // The server below the minimum takes no ticket, and its own release never lowers it.
      env.SEND_FENCE_ENABLED = false;
      await service.ensureSendingState({ environmentId: 'production' });
      expect(await service.checkSending()).toMatchObject({
        maySend: false,
        reason: 'settings_version_too_old',
        minimumCompatibleSettingsVersion: SEND_FENCE_SETTINGS_VERSION,
        serverSettingsVersion: SENDING_SETTINGS_VERSION,
      });
      expect(await new SendingStateService(inLine).mayTakeTickets()).toBe(false);

      // The rollback runbook's step: lower the minimum, and the older server sends again.
      await service.setMinimumCompatibleSettingsVersion(
        SENDING_MINIMUM_COMPATIBLE_SETTINGS_VERSION,
      );
      expect(await new SendingStateService(inLine).mayTakeTickets()).toBe(true);
    } finally {
      env.SEND_FENCE_ENABLED = isFenced;
      env.SENDING_ENABLED = enabled;
      env.SENDING_ENVIRONMENT_ID = environmentId;
    }
  });

  it('keeps the newer app-level usage reading (S13)', async () => {
    await service.ensureSendingState({ environmentId: 'production' });
    await service.writeAppUsage({ usagePercent: 40, readAt: new Date('2026-11-24T10:05:00Z') });
    await service.writeAppUsage({ usagePercent: 90, readAt: new Date('2026-11-24T10:00:00Z') });
    await service.writeAppUsage({ usagePercent: 140, readAt: new Date('2026-11-24T10:10:00Z') });
    expect(await service.readSendingState()).toMatchObject({ app_usage_percent: 100 });
  });

  it('may not send with SENDING_ENABLED off, or from a copy whose environment id differs (AC-17.21)', async () => {
    await service.ensureSendingState({ environmentId: 'production' });
    const { SENDING_ENABLED: enabled, SENDING_ENVIRONMENT_ID: environmentId } = env;
    try {
      env.SENDING_ENABLED = false;
      env.SENDING_ENVIRONMENT_ID = 'production';
      expect((await service.checkSending()).reason).toBe('sending_disabled');
      env.SENDING_ENABLED = true;
      env.SENDING_ENVIRONMENT_ID = 'test-server';
      expect(await service.checkSending()).toMatchObject({
        maySend: false,
        reason: 'environment_mismatch',
      });
      // A clock in line (WC-23, R48) — the worker's clock watch reads it in a real process.
      const inLine = { readClockSkewMilliseconds: () => 0 };
      expect(await new SendingStateService(inLine).mayTakeTickets()).toBe(false);
      env.SENDING_ENVIRONMENT_ID = 'production';
      expect(await new SendingStateService(inLine).mayTakeTickets()).toBe(true);
    } finally {
      env.SENDING_ENABLED = enabled;
      env.SENDING_ENVIRONMENT_ID = environmentId;
    }
  });
});
