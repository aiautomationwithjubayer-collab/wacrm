import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

/**
 * Shared connect/poll/disconnect state machine for the self-hosted-ish
 * WhatsApp providers (evolution-api, WaSenderAPI). Both back onto a
 * `{provider}-config` route pair with a compatible response shape
 * (`{connected, reason, base_url, webhook_url}` for GET, `{status, qr?}`
 * for the poll route) — see `evolution-config/route.ts` /
 * `wasender-config/route.ts`. Only the POST body field names differ
 * between providers, so `connect()` takes the raw payload rather than
 * baking in field names. `qr` stays null for providers with no QR API
 * (WaSenderAPI) — callers branch on that, not on which provider it is.
 */
export function useQrProvider(configPath: string) {
  const [connected, setConnected] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [configured, setConfigured] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [qr, setQr] = useState<string | null>(null);
  const [qrExpiresAt, setQrExpiresAt] = useState<string | null>(null);
  const [instanceName, setInstanceName] = useState('');
  const [baseUrl, setBaseUrl] = useState('');
  const [webhookUrl, setWebhookUrl] = useState('');
  const pollRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const stopPoll = useCallback(() => {
    if (pollRef.current) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  const pollQr = useCallback(async () => {
    try {
      const res = await fetch(`/api/whatsapp/${configPath}/qr`);
      const data = await res.json();
      if (!res.ok) return;
      if (data.status === 'connected') {
        setConnected(true);
        setStatus('connected');
        setQr(null);
        setQrExpiresAt(null);
        stopPoll();
        toast.success('WhatsApp connected.');
        return;
      }
      if (data.qr) {
        setQr(data.qr);
        setQrExpiresAt(data.expires_at ?? null);
      }
    } catch (err) {
      console.error(`${configPath} QR poll failed:`, err);
    }
  }, [configPath, stopPoll]);

  const fetchConfig = useCallback(async () => {
    try {
      const res = await fetch(`/api/whatsapp/${configPath}`);
      const data = await res.json();
      const isConfigured = !['no_config', 'no_account', 'db_error', 'unknown'].includes(data.reason);
      setConfigured(isConfigured);
      setConnected(Boolean(data.connected));
      setStatus(data.reason ?? (data.connected ? 'connected' : null));
      if (data.instance_name) setInstanceName((prev) => prev || data.instance_name);
      if (data.base_url) setBaseUrl((prev) => prev || data.base_url);
      if (data.webhook_url) setWebhookUrl(data.webhook_url);

      // Resume polling if a connection exists but isn't paired yet —
      // covers navigating away and coming back to Settings mid-setup.
      if (isConfigured && !data.connected && !pollRef.current) {
        await pollQr();
        pollRef.current = setInterval(pollQr, 4000);
      }
    } catch (err) {
      console.error(`${configPath} fetchConfig failed:`, err);
    }
  }, [configPath, pollQr]);

  useEffect(() => stopPoll, [stopPoll]);

  const connect = useCallback(
    async (payload: Record<string, unknown>) => {
      setConnecting(true);
      try {
        const res = await fetch(`/api/whatsapp/${configPath}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        const data = await res.json();
        if (!res.ok) {
          toast.error(data.error || 'Failed to save connection');
          return false;
        }
        const setupError = data.instance_creation_error || data.session_error || data.key_verification_error;
        if (setupError) {
          toast.error(`Saved, but couldn't verify the connection yet: ${setupError}`, { duration: 10000 });
        } else {
          toast.success('Connection saved.');
        }
        if (data.webhook_url) setWebhookUrl(data.webhook_url);
        setConfigured(true);
        setStatus((prev) => prev ?? 'disconnected');
        stopPoll();
        await pollQr();
        pollRef.current = setInterval(pollQr, 4000);
        return true;
      } catch (err) {
        console.error(`${configPath} connect error:`, err);
        toast.error('Failed to save connection');
        return false;
      } finally {
        setConnecting(false);
      }
    },
    [configPath, pollQr, stopPoll],
  );

  const disconnect = useCallback(async () => {
    if (!confirm('This will delete the current self-hosted WhatsApp connection. Continue?')) {
      return false;
    }
    try {
      const res = await fetch(`/api/whatsapp/${configPath}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || 'Failed to remove connection');
        return false;
      }
      stopPoll();
      setConfigured(false);
      setConnected(false);
      setStatus(null);
      setQr(null);
      setQrExpiresAt(null);
      setWebhookUrl('');
      toast.success('Connection removed.');
      return true;
    } catch (err) {
      console.error(`${configPath} disconnect error:`, err);
      toast.error('Failed to remove connection');
      return false;
    }
  }, [configPath, stopPoll]);

  return {
    connected,
    status,
    configured,
    connecting,
    qr,
    qrExpiresAt,
    instanceName,
    setInstanceName,
    baseUrl,
    setBaseUrl,
    webhookUrl,
    fetchConfig,
    connect,
    disconnect,
    refreshQr: pollQr,
  };
}
