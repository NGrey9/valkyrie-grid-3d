import type {
  HealthResponse,
  MatchAnalysis,
  SeriesListResponse,
} from '../types/api';

async function fetchJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    let detail = `HTTP ${response.status}`;
    try {
      const payload = (await response.json()) as { error?: string; detail?: string };
      if (payload.error || payload.detail) {
        detail = `${detail}: ${payload.error ?? payload.detail}`;
      }
    } catch {
      // Ignore non-JSON error body
    }
    throw new Error(`Request failed for ${url} (${detail})`);
  }

  return (await response.json()) as T;
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return fetchJson<HealthResponse>('/api/health', signal);
}

export function fetchSeries(
  options?: { team?: string; onlyLocal?: boolean },
  signal?: AbortSignal,
): Promise<SeriesListResponse> {
  const params = new URLSearchParams();
  if (options?.team) params.set('team', options.team);
  if (typeof options?.onlyLocal === 'boolean') {
    params.set('onlyLocal', String(options.onlyLocal));
  }
  const qs = params.toString();
  return fetchJson<SeriesListResponse>(`/api/series${qs ? `?${qs}` : ''}`, signal);
}

export function fetchMatchAnalysis(
  seriesId: string,
  map?: string,
  signal?: AbortSignal,
): Promise<MatchAnalysis> {
  const params = new URLSearchParams({ seriesId });
  if (map) {
    params.set('map', map);
  }
  return fetchJson<MatchAnalysis>(`/api/analyze?${params.toString()}`, signal);
}
