import { getEcosystemClient, requireEcosystemClient } from './client';
import type {
  MusicFavorite,
  MusicPlaylist,
  NocturneBookmark,
  NocturneLibraryItem,
  NocturneProgress,
  UpsertNocturneLibraryItemInput,
} from './types';

// ============================================================================
// Nocturne (Books / Manga / Audiobooks) Cloud Sync Helpers
// ============================================================================

export async function listNocturneProgress(): Promise<NocturneProgress[]> {
  const supabase = getEcosystemClient();
  if (!supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return [];

  const { data, error } = await supabase
    .from('nocturne_progress')
    .select('id, user_id, item_key, media_type, format, percent_complete, current_location, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data as NocturneProgress[]) ?? [];
}

export async function upsertNocturneProgress(input: {
  item_key: string;
  media_type: string;
  format?: string | null;
  percent_complete: number;
  current_location?: string | null;
}): Promise<NocturneProgress | null> {
  const supabase = getEcosystemClient();
  if (!supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return null;

  const { data, error } = await supabase
    .from('nocturne_progress')
    .upsert(
      {
        user_id: userId,
        item_key: input.item_key,
        media_type: input.media_type,
        format: input.format ?? null,
        percent_complete: Math.max(0, Math.min(100, input.percent_complete)),
        current_location: input.current_location ?? null,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,item_key' }
    )
    .select('id, user_id, item_key, media_type, format, percent_complete, current_location, updated_at')
    .single();

  if (error) throw new Error(error.message);
  return data as NocturneProgress;
}

export async function listNocturneBookmarks(itemKey?: string): Promise<NocturneBookmark[]> {
  const supabase = getEcosystemClient();
  if (!supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return [];

  let query = supabase
    .from('nocturne_bookmarks')
    .select('id, user_id, item_key, location, note, created_at')
    .eq('user_id', userId);
  if (itemKey) {
    query = query.eq('item_key', itemKey);
  }
  const { data, error } = await query.order('created_at', { ascending: false });
  if (error) throw new Error(error.message);
  return (data as NocturneBookmark[]) ?? [];
}

export async function addNocturneBookmark(input: {
  item_key: string;
  location: string;
  note?: string | null;
}): Promise<NocturneBookmark> {
  const supabase = requireEcosystemClient();
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) throw new Error('Sign in to sync bookmarks.');

  const { data, error } = await supabase
    .from('nocturne_bookmarks')
    .insert({
      user_id: userId,
      item_key: input.item_key,
      location: input.location,
      note: input.note ?? null,
    })
    .select('id, user_id, item_key, location, note, created_at')
    .single();

  if (error || !data) throw new Error(error?.message || 'Failed to add bookmark.');
  return data as NocturneBookmark;
}

export async function deleteNocturneBookmark(bookmarkId: string): Promise<void> {
  const supabase = requireEcosystemClient();
  const { error } = await supabase.from('nocturne_bookmarks').delete().eq('id', bookmarkId);
  if (error) throw new Error(error.message);
}

const NOCTURNE_LIBRARY_COLUMNS =
  'id, user_id, item_key, title, author, cover_url, media_type, format, source_id, source_url, series_id, metadata, added_at, updated_at';

export async function fetchNocturneLibrary(): Promise<NocturneLibraryItem[]> {
  const supabase = getEcosystemClient();
  if (!supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return [];

  const { data, error } = await supabase
    .from('nocturne_library')
    .select(NOCTURNE_LIBRARY_COLUMNS)
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data as NocturneLibraryItem[]) ?? [];
}

export async function upsertNocturneLibraryItem(
  input: UpsertNocturneLibraryItemInput
): Promise<NocturneLibraryItem | null> {
  const supabase = getEcosystemClient();
  if (!supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return null;

  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('nocturne_library')
    .upsert(
      {
        user_id: userId,
        item_key: input.item_key,
        title: input.title,
        author: input.author ?? 'Unknown Author',
        cover_url: input.cover_url ?? null,
        media_type: input.media_type ?? 'book',
        format: input.format ?? null,
        source_id: input.source_id ?? null,
        source_url: input.source_url ?? null,
        series_id: input.series_id ?? null,
        metadata: input.metadata ?? {},
        ...(input.added_at ? { added_at: input.added_at } : {}),
        updated_at: nowIso,
      },
      { onConflict: 'user_id,item_key' }
    )
    .select(NOCTURNE_LIBRARY_COLUMNS)
    .single();

  if (error) throw new Error(error.message);
  return data as NocturneLibraryItem;
}

export async function deleteNocturneLibraryItem(itemKey: string): Promise<void> {
  const supabase = getEcosystemClient();
  if (!supabase) return;
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return;

  const { error } = await supabase
    .from('nocturne_library')
    .delete()
    .eq('user_id', userId)
    .eq('item_key', itemKey);

  if (error) throw new Error(error.message);
}

export async function syncNocturneLibrary(
  localItems: UpsertNocturneLibraryItemInput[]
): Promise<NocturneLibraryItem[]> {
  const supabase = getEcosystemClient();
  if (!supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return [];

  const remoteItems = await fetchNocturneLibrary();
  const remoteByKey = new Map(remoteItems.map((item) => [item.item_key, item]));

  const nowIso = new Date().toISOString();
  const toUpload = localItems
    .filter((item) => Boolean(item.item_key) && !remoteByKey.has(item.item_key))
    .map((item) => ({
      user_id: userId,
      item_key: item.item_key,
      title: item.title,
      author: item.author ?? 'Unknown Author',
      cover_url: item.cover_url ?? null,
      media_type: item.media_type ?? 'book',
      format: item.format ?? null,
      source_id: item.source_id ?? null,
      source_url: item.source_url ?? null,
      series_id: item.series_id ?? null,
      metadata: item.metadata ?? {},
      added_at: item.added_at ?? nowIso,
      updated_at: nowIso,
    }));

  if (toUpload.length > 0) {
    const { data: inserted, error } = await supabase
      .from('nocturne_library')
      .upsert(toUpload, { onConflict: 'user_id,item_key' })
      .select(NOCTURNE_LIBRARY_COLUMNS);

    if (error) throw new Error(error.message);
    for (const row of (inserted as NocturneLibraryItem[]) ?? []) {
      remoteByKey.set(row.item_key, row);
    }
  }

  return Array.from(remoteByKey.values()).sort(
    (a, b) => Date.parse(b.updated_at || '') - Date.parse(a.updated_at || '')
  );
}

export async function loadSyncedNocturneSources<T = unknown>(): Promise<T[] | null> {
  const supabase = getEcosystemClient();
  if (!supabase) return null;
  const { data: sessionData } = await supabase.auth.getSession();
  const meta = sessionData.session?.user?.user_metadata as
    | { nocturne_sources?: unknown }
    | undefined;
  if (Array.isArray(meta?.nocturne_sources)) {
    return meta.nocturne_sources as T[];
  }
  return null;
}

export async function saveSyncedNocturneSources<T = unknown>(sources: T[]): Promise<void> {
  const supabase = getEcosystemClient();
  if (!supabase) return;
  const { data: sessionData } = await supabase.auth.getSession();
  if (!sessionData.session?.user?.id) return;
  const { error } = await supabase.auth.updateUser({
    data: { nocturne_sources: sources },
  });
  if (error) throw new Error(error.message);
}

// ============================================================================
// Music App Cloud Sync Helpers
// ============================================================================

export async function listMusicPlaylists(): Promise<MusicPlaylist[]> {
  const supabase = getEcosystemClient();
  if (!supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return [];

  const { data, error } = await supabase
    .from('music_playlists')
    .select('id, user_id, name, track_ids, updated_at')
    .eq('user_id', userId)
    .order('updated_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data as MusicPlaylist[]) ?? [];
}

export async function upsertMusicPlaylist(input: {
  id?: string;
  name: string;
  track_ids: string[];
}): Promise<MusicPlaylist> {
  const supabase = requireEcosystemClient();
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) throw new Error('Sign in to sync playlists.');

  const payload = {
    ...(input.id ? { id: input.id } : {}),
    user_id: userId,
    name: input.name.trim(),
    track_ids: input.track_ids,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('music_playlists')
    .upsert(payload)
    .select('id, user_id, name, track_ids, updated_at')
    .single();

  if (error || !data) throw new Error(error?.message || 'Failed to save playlist.');
  return data as MusicPlaylist;
}

export async function deleteMusicPlaylist(playlistId: string): Promise<void> {
  const supabase = requireEcosystemClient();
  const { error } = await supabase.from('music_playlists').delete().eq('id', playlistId);
  if (error) throw new Error(error.message);
}

export async function listMusicFavorites(): Promise<MusicFavorite[]> {
  const supabase = getEcosystemClient();
  if (!supabase) return [];
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) return [];

  const { data, error } = await supabase
    .from('music_favorites')
    .select('id, user_id, track_id, created_at')
    .eq('user_id', userId)
    .order('created_at', { ascending: false });

  if (error) throw new Error(error.message);
  return (data as MusicFavorite[]) ?? [];
}

export async function toggleMusicFavorite(trackId: string, favorite: boolean): Promise<void> {
  const supabase = requireEcosystemClient();
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user?.id;
  if (!userId) throw new Error('Sign in to sync favorites.');

  if (favorite) {
    const { error } = await supabase
      .from('music_favorites')
      .upsert({ user_id: userId, track_id: trackId }, { onConflict: 'user_id,track_id' });
    if (error) throw new Error(error.message);
  } else {
    const { error } = await supabase
      .from('music_favorites')
      .delete()
      .eq('user_id', userId)
      .eq('track_id', trackId);
    if (error) throw new Error(error.message);
  }
}
