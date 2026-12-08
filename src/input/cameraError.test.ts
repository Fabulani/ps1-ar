import { describe, it, expect } from 'vitest';
import { describeCameraError, CAMERA_CONSTRAINTS, startTimeoutError, videoElementError } from './cameraError';

const named = (name: string) => Object.assign(new Error(name), { name });

describe('CAMERA_CONSTRAINTS', () => {
  it('asks for the front camera at ideal 1280x720 without audio', () => {
    expect(CAMERA_CONSTRAINTS).toEqual({
      audio: false,
      video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 720 } },
    });
  });
});

describe('describeCameraError', () => {
  it('maps permission denial', () => {
    expect(describeCameraError(named('NotAllowedError')).reason).toBe('denied');
    expect(describeCameraError(named('PermissionDeniedError')).reason).toBe('denied');
    expect(describeCameraError(named('SecurityError')).reason).toBe('denied');
  });
  it('maps missing camera', () => {
    expect(describeCameraError(named('NotFoundError')).reason).toBe('no-camera');
    expect(describeCameraError(named('OverconstrainedError')).reason).toBe('no-camera');
  });
  it('maps busy camera', () => {
    expect(describeCameraError(named('NotReadableError')).reason).toBe('busy');
  });
  it('maps a missing mediaDevices API to unsupported', () => {
    expect(describeCameraError(new TypeError('x'), { hasMediaDevices: false }).reason).toBe('unsupported');
  });
  it('falls back to unknown with the original message', () => {
    const d = describeCameraError(new Error('boom'));
    expect(d.reason).toBe('unknown');
    expect(d.message).toContain('boom');
  });
  it('always returns a human readable message', () => {
    for (const n of ['NotAllowedError', 'NotFoundError', 'NotReadableError', 'Other']) {
      expect(describeCameraError(named(n)).message.length).toBeGreaterThan(10);
    }
  });
  it('maps play() being blocked to playBlocked, not denied', () => {
    expect(describeCameraError(named('NotAllowedError'), { stage: 'play' }).reason).toBe('playBlocked');
    expect(describeCameraError(named('NotAllowedError')).reason).toBe('denied');
  });
  it('maps the start timeout to timeout', () => {
    expect(describeCameraError(startTimeoutError(), { stage: 'play' }).reason).toBe('timeout');
    expect(describeCameraError(startTimeoutError()).reason).toBe('timeout');
  });
  it('maps a video element error to videoError', () => {
    expect(describeCameraError(videoElementError()).reason).toBe('videoError');
  });
  it('keeps other play() failures on their normal mapping', () => {
    expect(describeCameraError(named('NotSupportedError'), { stage: 'play' }).reason).toBe('unknown');
  });
});
