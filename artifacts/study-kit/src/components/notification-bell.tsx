import { useEffect, useState } from 'react';
import { Bell, CheckCheck, X } from 'lucide-react';
import { getAccessToken, getStoredUser } from '@/lib/auth';

type NotificationRow = {
  id: string;
  type: string;
  title: string;
  body: string;
  document_id: string | null;
  from_user_id: string | null;
  read: boolean;
  created_at: string;
};

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL || '').replace(/\\/$/, '');
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY || '';

function relativeTime(value: string) {
  const seconds = Math.max(0, Math.floor((Date.now() - new Date(value).getTime()) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return Math.floor(seconds / 60) + 'm ago';
  if (seconds < 86400) return Math.floor(seconds / 3600) + 'h ago';
  if (seconds < 604800) return Math.floor(seconds / 86400) + 'd ago';
  return new Date(value).toLocaleDateString();
}

export default function NotificationBell() {
  const user = getStoredUser();
  const [token, setToken] = useState(getAccessToken());
  const [items, setItems] = useState<NotificationRow[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = async () => {
    if (!token || !user?.id || !supabaseUrl || !anonKey) return;
    const response = await fetch(
      supabaseUrl + '/rest/v1/notifications?select=id,type,title,body,document_id,from_user_id,read,created_at&order=created_at.desc&limit=30',
      { headers: { apikey: anonKey, Authorization: 'Bearer ' + token } },
    );
    if (response.ok) setItems(await response.json() as NotificationRow[]);
  };

  useEffect(() => {
    const refreshToken = () => setToken(getAccessToken());
    window.addEventListener('flexus-auth-state-change', refreshToken);
    return () => window.removeEventListener('flexus-auth-state-change', refreshToken);
  }, []);

  useEffect(() => {
    if (!user?.id || !token || !supabaseUrl || !anonKey) return;
    let cancelled = false;
    let socket: WebSocket | null = null;
    let heartbeat: number | undefined;
    let reconnect: number | undefined;
    let ref = 1;

    const refresh = async () => {
      try {
        const response = await fetch(
          supabaseUrl + '/rest/v1/notifications?select=id,type,title,body,document_id,from_user_id,read,created_at&order=created_at.desc&limit=30',
          { headers: { apikey: anonKey, Authorization: 'Bearer ' + token } },
        );
        if (response.ok && !cancelled) setItems(await response.json() as NotificationRow[]);
      } catch {
        // Keep the last successfully loaded notification list.
      }
    };

    void refresh();

    const connect = () => {
      if (cancelled) return;
      try {
        const endpoint = new URL(supabaseUrl);
        endpoint.protocol = endpoint.protocol === 'https:' ? 'wss:' : 'ws:';
        endpoint.pathname = '/realtime/v1/websocket';
        endpoint.search = '';
        endpoint.searchParams.set('apikey', anonKey);
        endpoint.searchParams.set('vsn', '1.0.0');
        socket = new WebSocket(endpoint.toString());

        socket.onopen = () => {
          socket?.send(JSON.stringify({
            topic: 'realtime:notifications-' + user.id,
            event: 'phx_join',
            payload: {
              config: {
                broadcast: { ack: false, self: false },
                presence: { key: '' },
                postgres_changes: [{
                  event: '*',
                  schema: 'public',
                  table: 'notifications',
                  filter: 'user_id=eq.' + user.id,
                }],
              },
              access_token: token,
            },
            ref: String(ref++),
          }));
          heartbeat = window.setInterval(() => {
            if (socket?.readyState === WebSocket.OPEN) {
              socket.send(JSON.stringify({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: String(ref++) }));
            }
          }, 25000);
        };

        socket.onmessage = event => {
          try {
            const message = JSON.parse(String(event.data)) as { event?: string; payload?: { data?: { type?: string } } };
            if (message.event === 'postgres_changes' || message.payload?.data?.type) void refresh();
          } catch {
            // Ignore malformed Realtime frames.
          }
        };

        socket.onclose = () => {
          if (heartbeat !== undefined) window.clearInterval(heartbeat);
          if (!cancelled) reconnect = window.setTimeout(connect, 1800);
        };
      } catch {
        if (!cancelled) reconnect = window.setTimeout(connect, 3000);
      }
    };

    connect();
    return () => {
      cancelled = true;
      if (heartbeat !== undefined) window.clearInterval(heartbeat);
      if (reconnect !== undefined) window.clearTimeout(reconnect);
      socket?.close();
    };
  }, [user?.id, token]);

  const unread = items.filter(item => !item.read).length;

  const markRead = async (item: NotificationRow) => {
    if (!item.read && token) {
      await fetch(supabaseUrl + '/rest/v1/notifications?id=eq.' + encodeURIComponent(item.id), {
        method: 'PATCH',
        headers: { apikey: anonKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ read: true }),
      });
      setItems(previous => previous.map(row => row.id === item.id ? { ...row, read: true } : row));
    }
    setOpen(false);
    if (item.document_id) window.location.assign('/document/' + item.document_id);
  };

  const markAllRead = async () => {
    if (!token || unread === 0) return;
    setBusy(true);
    try {
      const response = await fetch(supabaseUrl + '/rest/v1/notifications?read=eq.false', {
        method: 'PATCH',
        headers: { apikey: anonKey, Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ read: true }),
      });
      if (response.ok) setItems(previous => previous.map(item => ({ ...item, read: true })));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <button type="button" onClick={() => setOpen(value => !value)} className="relative flex h-9 w-9 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground" aria-label={unread ? 'Notifications, ' + unread + ' unread' : 'Notifications'} aria-expanded={open}>
        <Bell size={17}/>
        {unread > 0 && <span className="absolute -right-1 -top-1 flex min-h-[17px] min-w-[17px] items-center justify-center rounded-full bg-red-500 px-1 text-[9px] font-semibold leading-none text-white">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && <div className="absolute right-0 top-11 z-[150] w-[min(22rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-border bg-card shadow-2xl">
        <div className="flex items-center justify-between border-b border-border px-4 py-3">
          <h2 className="text-sm font-semibold">Notifications</h2>
          <div className="flex items-center gap-2">
            <button type="button" onClick={() => void markAllRead()} disabled={busy || unread === 0} className="text-[10px] text-muted-foreground hover:text-foreground disabled:opacity-40"><CheckCheck size={13} className="mr-1 inline"/>Mark all as read</button>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close notifications" className="rounded p-1 text-muted-foreground hover:bg-secondary"><X size={14}/></button>
          </div>
        </div>
        <div className="max-h-[min(65vh,28rem)] overflow-y-auto">
          {items.length === 0 ? <p className="px-4 py-10 text-center text-xs text-muted-foreground">No notifications yet</p> : items.map(item => (
            <button key={item.id} type="button" onClick={() => void markRead(item)} className={'block w-full border-b border-border px-4 py-3 text-left last:border-0 hover:bg-secondary/70 ' + (!item.read ? 'bg-primary/[.04]' : '')}>
              <div className="flex items-start gap-2">
                {!item.read && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-red-500"/>}
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold">{item.title}</span>
                  <span className="mt-1 block text-xs leading-5 text-muted-foreground">{item.body}</span>
                  <span className="mt-1.5 block text-[10px] text-muted-foreground">{relativeTime(item.created_at)}</span>
                </span>
              </div>
            </button>
          ))}
        </div>
      </div>}
    </div>
  );
}
