import React, { useMemo, useState } from 'react';
import { Check, Pencil, Plus, Trash2, X } from 'lucide-react';
import type { Match, Player, Team } from '../types/cricket';
import { db } from '../db/database';
import { generateId } from '../engine/scoring';
import { ConfirmModal } from './ConfirmModal';

interface TeamsViewProps {
  teams: Team[];
  players: Player[];
  matches: Match[];
}

const TEAM_COLORS = [
  '#0E6B47',
  '#1D4ED8',
  '#C02E2E',
  '#B45309',
  '#0F766E',
  '#334155',
  '#6D28D9',
  '#BE185D',
];

export const TeamsView: React.FC<TeamsViewProps> = ({ teams, players, matches }) => {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Team | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Team | null>(null);

  const [name, setName] = useState('');
  const [shortCode, setShortCode] = useState('');
  const [accentColor, setAccentColor] = useState(TEAM_COLORS[0]);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [quickPlayerName, setQuickPlayerName] = useState('');
  const [error, setError] = useState('');

  const playerMap = useMemo(() => {
    const map = new Map<string, Player>();
    for (const p of players) map.set(p.id, p);
    return map;
  }, [players]);

  const teamRecords = useMemo(() => {
    const rec = new Map<string, { played: number; won: number; lost: number; tied: number }>();
    for (const t of teams) rec.set(t.id, { played: 0, won: 0, lost: 0, tied: 0 });
    for (const m of matches) {
      if (m.status !== 'completed') continue;
      for (const side of [m.sideA, m.sideB]) {
        const r = rec.get(side.id);
        if (!r) continue;
        r.played += 1;
        if (m.result?.type === 'tie') r.tied += 1;
        else if (m.result?.winnerSideId === side.id) r.won += 1;
        else if (m.result?.winnerSideId) r.lost += 1;
      }
    }
    return rec;
  }, [teams, matches]);

  const openCreate = () => {
    setEditing(null);
    setName('');
    setShortCode('');
    setAccentColor(TEAM_COLORS[teams.length % TEAM_COLORS.length]);
    setSelectedIds([]);
    setQuickPlayerName('');
    setError('');
    setSheetOpen(true);
  };

  const openEdit = (t: Team) => {
    setEditing(t);
    setName(t.name);
    setShortCode(t.shortCode);
    setAccentColor(t.accentColor);
    setSelectedIds([...t.playerIds]);
    setQuickPlayerName('');
    setError('');
    setSheetOpen(true);
  };

  const togglePlayer = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleQuickAddPlayer = async () => {
    const trimmed = quickPlayerName.trim();
    if (!trimmed) return;
    const parts = trimmed.split(/\s+/);
    const short = parts.length > 1 ? `${parts[0][0].toUpperCase()}. ${parts.slice(1).join(' ')}` : trimmed;
    const now = Date.now();
    const newP: Player = {
      id: generateId('p'),
      name: trimmed,
      shortName: short,
      role: 'all-rounder',
      battingStyle: 'right-hand',
      bowlingStyle: 'right-arm-medium',
      createdAt: now,
      updatedAt: now,
    };
    await db.players.put(newP);
    setSelectedIds((prev) => [...prev, newP.id]);
    setQuickPlayerName('');
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Enter a team name.');
      return;
    }
    const code =
      shortCode.trim().toUpperCase().slice(0, 4) ||
      trimmed
        .split(/\s+/)
        .map((w) => w[0])
        .join('')
        .toUpperCase()
        .slice(0, 3);
    const now = Date.now();
    const record: Team = {
      id: editing ? editing.id : generateId('t'),
      name: trimmed,
      shortCode: code,
      accentColor,
      playerIds: selectedIds,
      createdAt: editing ? editing.createdAt : now,
      updatedAt: now,
    };
    await db.teams.put(record);
    setSheetOpen(false);
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    await db.teams.delete(deleteTarget.id);
    setDeleteTarget(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-4xl font-bold tracking-tight text-[#111815] dark:text-[#F1F5F3]">
            Teams
          </h1>
          <p className="mt-1 text-sm text-[#526059] dark:text-[#8FA098]">
            {teams.length} {teams.length === 1 ? 'team' : 'teams'} · Manage squads for team matches
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-sm font-semibold transition-colors whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>Create Team</span>
        </button>
      </div>

      {teams.length === 0 ? (
        <div className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-8 text-center">
          <p className="text-sm text-[#526059] dark:text-[#8FA098]">
            No teams yet. Create a team and assign players to run organized Team vs Team matches.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {teams.map((t) => {
            const rec = teamRecords.get(t.id) || { played: 0, won: 0, lost: 0, tied: 0 };
            const validMembers = t.playerIds
              .map((id) => playerMap.get(id))
              .filter((p): p is Player => Boolean(p));

            return (
              <div
                key={t.id}
                className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 flex flex-col justify-between gap-4"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className="w-11 h-11 rounded-xl flex items-center justify-center font-display text-lg font-bold text-white shrink-0"
                        style={{ backgroundColor: t.accentColor }}
                      >
                        {t.shortCode}
                      </div>
                      <div className="min-w-0">
                        <h2 className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3] truncate leading-tight">
                          {t.name}
                        </h2>
                        <div className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5 tabular-nums">
                          {validMembers.length} players · {rec.won}W {rec.lost}L{rec.tied > 0 ? ` ${rec.tied}T` : ''}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(t)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098] hover:bg-[#F4F6F5] dark:hover:bg-[#1E2A24]"
                        aria-label={`Edit ${t.name}`}
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(t)}
                        className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-xl text-[#526059] dark:text-[#8FA098] hover:text-[#C02E2E] dark:hover:text-[#EF5350] hover:bg-[#C02E2E]/10"
                        aria-label={`Delete ${t.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {validMembers.length > 0 && (
                    <p className="mt-4 text-xs text-[#526059] dark:text-[#8FA098] leading-relaxed line-clamp-2">
                      {validMembers.map((p) => p.shortName).join(' · ')}
                    </p>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => openEdit(t)}
                  className="w-full min-h-[40px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-medium text-[#111815] dark:text-[#F1F5F3] hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520] transition-colors"
                >
                  Manage Squad
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Team Editor Modal */}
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
            className="w-full sm:max-w-lg max-h-[92dvh] flex flex-col rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] shadow-2xl overflow-hidden"
          >
            <div className="flex items-center justify-between px-6 pt-5 pb-3 border-b border-[#DFE4E1] dark:border-[#23302A]">
              <h2 className="font-display text-2xl font-bold text-[#111815] dark:text-[#F1F5F3]">
                {editing ? 'Edit Team' : 'Create Team'}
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

            <div className="flex-1 overflow-y-auto px-6 py-4 space-y-4">
              {error && (
                <p className="text-xs font-medium text-[#C02E2E] dark:text-[#EF5350]">{error}</p>
              )}

              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Team name
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="e.g. Riverside CC"
                    autoFocus
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3] focus:outline-none focus:ring-2 focus:ring-[#0E6B47]/40"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
                    Code
                  </label>
                  <input
                    type="text"
                    maxLength={4}
                    value={shortCode}
                    onChange={(e) => setShortCode(e.target.value.toUpperCase())}
                    placeholder="RCC"
                    className="w-full min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num uppercase text-[#111815] dark:text-[#F1F5F3] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1.5">
                  Team color
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {TEAM_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setAccentColor(hex)}
                      className={`w-9 h-9 rounded-xl flex items-center justify-center transition-transform ${
                        accentColor === hex ? 'scale-105 ring-2 ring-offset-2 ring-[#111815] dark:ring-white dark:ring-offset-[#131B17]' : ''
                      }`}
                      style={{ backgroundColor: hex }}
                      aria-label={`Select color ${hex}`}
                    >
                      {accentColor === hex && <Check className="w-4 h-4 text-white" />}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#526059] dark:text-[#8FA098]">
                    Squad members ({selectedIds.length} selected)
                  </label>
                </div>

                {/* Quick inline add player */}
                <div className="flex gap-2 mb-3">
                  <input
                    type="text"
                    value={quickPlayerName}
                    onChange={(e) => setQuickPlayerName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleQuickAddPlayer();
                      }
                    }}
                    placeholder="Quick add new player name..."
                    className="flex-1 min-h-[40px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm text-[#111815] dark:text-[#F1F5F3]"
                  />
                  <button
                    type="button"
                    onClick={handleQuickAddPlayer}
                    className="min-h-[40px] px-3.5 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-semibold text-[#111815] dark:text-[#F1F5F3] hover:bg-[#F4F6F5] dark:hover:bg-[#1E2A24]"
                  >
                    Add
                  </button>
                </div>

                <div className="rounded-xl border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A] max-h-56 overflow-y-auto">
                  {players.length === 0 ? (
                    <div className="p-4 text-xs text-[#526059] dark:text-[#8FA098] text-center">
                      Use the field above to add your first players.
                    </div>
                  ) : (
                    players
                      .slice()
                      .sort((a, b) => a.name.localeCompare(b.name))
                      .map((p) => {
                        const checked = selectedIds.includes(p.id);
                        return (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => togglePlayer(p.id)}
                            className="w-full min-h-[44px] px-3.5 py-2 flex items-center justify-between text-left hover:bg-[#F8FAF9] dark:hover:bg-[#17211C]"
                          >
                            <span className="text-sm text-[#111815] dark:text-[#F1F5F3] truncate">
                              {p.name}
                            </span>
                            <span
                              className={`w-5 h-5 rounded-md flex items-center justify-center border ${
                                checked
                                  ? 'bg-[#0E6B47] dark:bg-[#22A06B] border-[#0E6B47] dark:border-[#22A06B] text-white'
                                  : 'border-[#CFD7D3] dark:border-[#34463D]'
                              }`}
                            >
                              {checked && <Check className="w-3.5 h-3.5" />}
                            </span>
                          </button>
                        );
                      })
                  )}
                </div>
              </div>
            </div>

            <div className="px-6 pt-3 pb-6 sm:pb-5 border-t border-[#DFE4E1] dark:border-[#23302A] flex gap-2.5">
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
                {editing ? 'Save Team' : 'Create Team'}
              </button>
            </div>
          </form>
        </div>
      )}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Delete team?"
        message={`Delete ${deleteTarget?.name || ''}? Players and previous matches will remain safe.`}
        confirmLabel="Delete"
        destructive
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
};
