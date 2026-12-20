import React, { useMemo, useState } from 'react';
import { Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import type {
  BattingStyle,
  BowlingStyle,
  Player,
  PlayerCareerStats,
  PlayerRole,
} from '../types/cricket';
import { db } from '../db/database';
import { generateId } from '../engine/scoring';
import { ConfirmModal } from './ConfirmModal';

interface PlayersViewProps {
  players: Player[];
  careerStats: Map<string, PlayerCareerStats>;
  onSelectPlayer: (player: Player) => void;
}

const ROLE_LABELS: Record<PlayerRole, string> = {
  batter: 'Batter',
  bowler: 'Bowler',
  'all-rounder': 'All-Rounder',
  'wicket-keeper': 'Wicket-Keeper',
};

const BOWLING_LABELS: Record<BowlingStyle, string> = {
  'right-arm-fast': 'Right-arm Fast',
  'right-arm-medium': 'Right-arm Medium',
  'right-arm-off-spin': 'Right-arm Off Spin',
  'right-arm-leg-spin': 'Right-arm Leg Spin',
  'left-arm-fast': 'Left-arm Fast',
  'left-arm-medium': 'Left-arm Medium',
  'left-arm-orthodox': 'Left-arm Orthodox',
  'left-arm-chinaman': 'Left-arm Wrist Spin',
  none: 'Does not bowl',
};

function deriveShortName(full: string): string {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return parts[0] || '';
  return `${parts[0][0].toUpperCase()}. ${parts.slice(1).join(' ')}`;
}

export const PlayersView: React.FC<PlayersViewProps> = ({
  players,
  careerStats,
  onSelectPlayer,
}) => {
  const [search, setSearch] = useState('');
  const [roleFilter, setRoleFilter] = useState<'all' | PlayerRole>('all');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Player | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Player | null>(null);

  const [name, setName] = useState('');
  const [shortName, setShortName] = useState('');
  const [role, setRole] = useState<PlayerRole>('all-rounder');
  const [battingStyle, setBattingStyle] = useState<BattingStyle>('right-hand');
  const [bowlingStyle, setBowlingStyle] = useState<BowlingStyle>('right-arm-medium');
  const [jerseyNumber, setJerseyNumber] = useState('');
  const [error, setError] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return players
      .filter((p) => (roleFilter === 'all' ? true : p.role === roleFilter))
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.shortName.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [players, search, roleFilter]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setShortName('');
    setRole('all-rounder');
    setBattingStyle('right-hand');
    setBowlingStyle('right-arm-medium');
    setJerseyNumber('');
    setError('');
    setSheetOpen(true);
  };

  const openEdit = (p: Player) => {
    setEditing(p);
    setName(p.name);
    setShortName(p.shortName);
    setRole(p.role);
    setBattingStyle(p.battingStyle);
    setBowlingStyle(p.bowlingStyle);
    setJerseyNumber(p.jerseyNumber !== undefined ? String(p.jerseyNumber) : '');
    setError('');
    setSheetOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a player name.');
      return;
    }
    const now = Date.now();
    const parsedJersey = jerseyNumber.trim() ? Number(jerseyNumber) : undefined;
    const record: Player = {
      id: editing ? editing.id : generateId('p'),
      name: trimmed,
      shortName: shortName.trim() || deriveShortName(trimmed),
      role,
      battingStyle,
      bowlingStyle,
      jerseyNumber: Number.isFinite(parsedJersey) ? parsedJersey : undefined,
      createdAt: editing ? editing.createdAt : now,
      updatedAt: now,
    };
    await db.players.put(record);
    setSheetOpen(false);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    await db.transaction('rw', [db.players, db.teams], async () => {
      await db.players.delete(deleteTarget.id);
      const allTeams = await db.teams.toArray();
      for (const t of allTeams) {
        if (t.playerIds.includes(deleteTarget.id)) {
          await db.teams.update(t.id, {
            playerIds: t.playerIds.filter((id) => id !== deleteTarget.id),
            updatedAt: Date.now(),
          });
        }
      }
    });
    setDeleteTarget(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-[#111815] dark:text-[#F1F5F3]">
            Players
          </h1>
          <p className="mt-1 text-sm text-[#526059] dark:text-[#8FA098]">
            {players.length} total · Tap any player for career stats
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-sm font-semibold transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Add Player</span>
        </button>
      </div>

      {/* Search & Role Filters */}
      <div className="flex flex-col md:flex-row gap-3 md:items-center justify-between">
        <div className="relative flex-1 max-w-sm">
          <Search className="w-4 h-4 text-[#526059] dark:text-[#8FA098] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search players..."
            className="w-full min-h-[44px] pl-10 pr-4 rounded-xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3] placeholder:text-[#7A8982] focus:outline-none focus:ring-2 focus:ring-[#0E6B47]/40 dark:focus:ring-[#22A06B]/40"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-xl bg-[#E7ECE9] dark:bg-[#18221D] overflow-x-auto">
          {(['all', 'batter', 'bowler', 'all-rounder', 'wicket-keeper'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRoleFilter(r)}
              className={`min-h-[36px] px-3 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                roleFilter === r
                  ? 'bg-white dark:bg-[#0B110E] text-[#111815] dark:text-[#F1F5F3] shadow-xs'
                  : 'text-[#526059] dark:text-[#8FA098] hover:text-[#111815] dark:hover:text-[#F1F5F3]'
              }`}
            >
              {r === 'all' ? 'All' : ROLE_LABELS[r]}
            </button>
          ))}
        </div>
      </div>

      {/* Player List */}
      {filtered.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-8 text-center">
          <p className="text-sm text-[#526059] dark:text-[#8FA098]">
            {players.length === 0
              ? 'No players added yet. Create players here or directly inside match setup.'
              : 'No players match your search or role filter.'}
          </p>
        </div>
      ) : (
        <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A] overflow-hidden">
          {filtered.map((p) => {
            const st = careerStats.get(p.id);
            return (
              <div
                key={p.id}
                className="flex items-center justify-between gap-3 px-4 md:px-5 py-3.5 hover:bg-[#F8FAF9] dark:hover:bg-[#17211C] transition-colors"
              >
                <button
                  type="button"
                  onClick={() => onSelectPlayer(p)}
                  className="flex-1 flex items-center gap-3.5 min-w-0 text-left"
                >
                  <div className="w-10 h-10 rounded-full bg-[#E7ECE9] dark:bg-[#1D2B24] flex items-center justify-center font-mono-num text-sm font-bold text-[#0E6B47] dark:text-[#22A06B] shrink-0">
                    {p.jerseyNumber !== undefined ? p.jerseyNumber : p.name.slice(0, 2).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[#111815] dark:text-[#F1F5F3] truncate">
                      {p.name}
                    </div>
                    <div className="text-xs text-[#526059] dark:text-[#8FA098] truncate mt-0.5">
                      {ROLE_LABELS[p.role]} · {p.battingStyle === 'left-hand' ? 'LHB' : 'RHB'}
                      {st && st.matches > 0
                        ? ` · ${st.runs} runs · ${st.wickets} wkts`
                        : ''}
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => openEdit(p)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098] hover:text-[#111815] dark:hover:text-[#F1F5F3] hover:bg-[#E7ECE9] dark:hover:bg-[#1E2A24]"
                    aria-label={`Edit ${p.name}`}
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(p)}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098] hover:text-[#C02E2E] dark:hover:text-[#EF5350] hover:bg-[#C02E2E]/10"
                    aria-label={`Delete ${p.name}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Add/Edit Bottom Sheet Modal */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setSheetOpen(false)}
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleSave}
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6 shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                {editing ? 'Edit Player' : 'New Player'}
              </h2>
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098] hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520]"
                aria-label="Close"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {error && (
              <p className="text-xs font-medium text-[#C02E2E] dark:text-[#EF5350]">{error}</p>
            )}

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Full name
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Aarav Sharma"
                  autoFocus
                  className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3] focus:outline-none focus:ring-2 focus:ring-[#0E6B47]/40"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Scoreboard name
                  </label>
                  <input
                    type="text"
                    value={shortName}
                    onChange={(e) => setShortName(e.target.value)}
                    placeholder="Auto (e.g. A. Sharma)"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3] focus:outline-none focus:ring-2 focus:ring-[#0E6B47]/40"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Jersey number
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={999}
                    value={jerseyNumber}
                    onChange={(e) => setJerseyNumber(e.target.value)}
                    placeholder="Optional"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3] focus:outline-none focus:ring-2 focus:ring-[#0E6B47]/40"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Primary role
                  </label>
                  <select
                    value={role}
                    onChange={(e) => setRole(e.target.value as PlayerRole)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3] focus:outline-none"
                  >
                    {(Object.keys(ROLE_LABELS) as PlayerRole[]).map((r) => (
                      <option key={r} value={r}>
                        {ROLE_LABELS[r]}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Batting style
                  </label>
                  <select
                    value={battingStyle}
                    onChange={(e) => setBattingStyle(e.target.value as BattingStyle)}
                    className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3] focus:outline-none"
                  >
                    <option value="right-hand">Right-hand bat</option>
                    <option value="left-hand">Left-hand bat</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                  Bowling style
                </label>
                <select
                  value={bowlingStyle}
                  onChange={(e) => setBowlingStyle(e.target.value as BowlingStyle)}
                  className="w-full min-h-[44px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3] focus:outline-none"
                >
                  {(Object.keys(BOWLING_LABELS) as BowlingStyle[]).map((b) => (
                    <option key={b} value={b}>
                      {BOWLING_LABELS[b]}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="pt-2 flex gap-2.5">
              <button
                type="button"
                onClick={() => setSheetOpen(false)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium text-[#111815] dark:text-[#F1F5F3]"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 min-h-[44px] rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-sm font-semibold"
              >
                {editing ? 'Save Changes' : 'Add Player'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete player?"
        message={`Remove ${deleteTarget?.name || ''} from your roster? Historical match records will remain intact.`}
        confirmLabel="Delete"
        destructive
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
