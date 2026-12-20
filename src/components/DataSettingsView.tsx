import React, { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Moon,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import type { BackupPayload } from '../types/cricket';
import type { ThemeMode } from '../hooks/useTheme';
import {
  clearAllData,
  exportBackupPayload,
  restoreBackupPayload,
  validateBackupPayload,
} from '../db/database';
import { loadSampleClubData } from '../db/seed';
import { PWAInstallButton } from './PWAInstallButton';
import { ConfirmModal } from './ConfirmModal';

interface DataSettingsViewProps {
  counts: { players: number; teams: number; matches: number; deliveries: number };
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export const DataSettingsView: React.FC<DataSettingsViewProps> = ({
  counts,
  theme,
  onToggleTheme,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pendingRestore, setPendingRestore] = useState<BackupPayload | null>(null);
  const [restoreMode, setRestoreMode] = useState<'merge' | 'replace'>('merge');
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  const handleExport = async () => {
    try {
      const payload = await exportBackupPayload();
      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `crease-backup-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setStatusMessage({ type: 'ok', text: 'JSON backup downloaded to your device.' });
    } catch {
      setStatusMessage({ type: 'err', text: 'Failed to export backup.' });
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const validation = validateBackupPayload(parsed);
      if (!validation.valid || !validation.payload) {
        setStatusMessage({ type: 'err', text: validation.error || 'Invalid backup file.' });
        return;
      }
      setPendingRestore(validation.payload);
      setStatusMessage(null);
    } catch {
      setStatusMessage({ type: 'err', text: 'Could not read JSON file. Please check the file format.' });
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore) return;
    try {
      await restoreBackupPayload(pendingRestore, restoreMode);
      setStatusMessage({
        type: 'ok',
        text: `Restored ${pendingRestore.matches.length} matches, ${pendingRestore.teams.length} teams, and ${pendingRestore.players.length} players.`,
      });
    } catch {
      setStatusMessage({ type: 'err', text: 'Restore failed. Local database unchanged.' });
    } finally {
      setPendingRestore(null);
    }
  };

  const handleLoadSample = async () => {
    await loadSampleClubData();
    setStatusMessage({ type: 'ok', text: 'Sample teams and match added (skipped if players already exist).' });
  };

  const handleClearAll = async () => {
    await clearAllData();
    setClearConfirmOpen(false);
    setStatusMessage({ type: 'ok', text: 'All local data cleared from IndexedDB.' });
  };

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-4xl font-bold tracking-tight text-[#111815] dark:text-[#F1F5F3]">
          Data &amp; Settings
        </h1>
        <p className="mt-1 text-sm text-[#526059] dark:text-[#8FA098]">
          100% local storage via IndexedDB · Zero cloud servers or accounts
        </p>
      </div>

      {statusMessage && (
        <div
          className={`rounded-xl px-4 py-3 text-sm font-medium flex items-center gap-2 ${
            statusMessage.type === 'ok'
              ? 'bg-[#0E6B47]/12 text-[#0E6B47] dark:text-[#22A06B]'
              : 'bg-[#C02E2E]/12 text-[#C02E2E] dark:text-[#EF5350]'
          }`}
        >
          {statusMessage.type === 'ok' && <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Local Storage Counts */}
      <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5">
        <h2 className="font-display text-xl font-bold mb-3">Local Database</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            { label: 'Matches', value: counts.matches },
            { label: 'Ball Events', value: counts.deliveries },
            { label: 'Teams', value: counts.teams },
            { label: 'Players', value: counts.players },
          ].map((c) => (
            <div key={c.label} className="rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] p-3.5">
              <div className="font-mono-num text-2xl font-bold">{c.value}</div>
              <div className="text-xs text-[#526059] dark:text-[#8FA098]">{c.label}</div>
            </div>
          ))}
        </div>
      </section>

      {/* JSON Backup & Restore */}
      <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-5 space-y-4">
        <div>
          <h2 className="font-display text-xl font-bold">JSON Backup &amp; Restore</h2>
          <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1">
            Export your entire club history to a portable JSON file or restore from a previous backup.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row gap-3">
          <button
            type="button"
            onClick={handleExport}
            className="flex-1 inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl bg-[#0E6B47] hover:bg-[#0A5739] dark:bg-[#22A06B] dark:hover:bg-[#1B8A5B] text-white text-sm font-semibold transition-colors"
          >
            <Download className="w-4 h-4" />
            <span>Export JSON Backup</span>
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex-1 inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-semibold text-[#111815] dark:text-[#F1F5F3] hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520] transition-colors"
          >
            <Upload className="w-4 h-4" />
            <span>Import JSON Backup</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            onChange={handleFileChange}
            className="hidden"
          />
        </div>
      </section>

      {/* Appearance & Offline App */}
      <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] divide-y divide-[#DFE4E1] dark:divide-[#23302A]">
        <div className="p-5 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold">Theme</h2>
            <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
              Switch between bright daylight and dark floodlit modes
            </p>
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-semibold whitespace-nowrap"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{theme === 'dark' ? 'Switch to Light' : 'Switch to Dark'}</span>
          </button>
        </div>

        <div className="p-5 flex items-center justify-between gap-4 flex-wrap">
          <div>
            <h2 className="text-sm font-semibold">Install Offline App</h2>
            <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
              Add Crease to your home screen for full offline scoring
            </p>
          </div>
          <PWAInstallButton />
        </div>

        {counts.players === 0 && (
          <div className="p-5 flex items-center justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold">Sample Club Data</h2>
              <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
                Populate two sample teams and a completed 4-over match
              </p>
            </div>
            <button
              type="button"
              onClick={handleLoadSample}
              className="min-h-[42px] px-4 rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-xs font-semibold hover:bg-[#F4F6F5] dark:hover:bg-[#1A2520]"
            >
              Load Sample Data
            </button>
          </div>
        )}
      </section>

      {/* Danger Zone */}
      <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#C02E2E]/30 p-5 flex items-center justify-between gap-4 flex-wrap">
        <div>
          <h2 className="text-sm font-semibold text-[#C02E2E] dark:text-[#EF5350]">Clear All Local Data</h2>
          <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
            Permanently deletes all matches, players, teams, and deliveries on this device.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setClearConfirmOpen(true)}
          className="inline-flex items-center gap-2 min-h-[42px] px-4 rounded-xl bg-[#C02E2E] hover:bg-[#A62525] text-white text-xs font-semibold"
        >
          <Trash2 className="w-4 h-4" />
          <span>Clear Data</span>
        </button>
      </section>

      {/* Restore Preview Modal */}
      {pendingRestore && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
          onClick={() => setPendingRestore(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6 space-y-4"
          >
            <h3 className="font-display text-2xl font-bold">Restore Backup</h3>
            <p className="text-xs text-[#526059] dark:text-[#8FA098]">
              Exported {pendingRestore.exportedAt.slice(0, 10)} · {pendingRestore.matches.length} matches · {pendingRestore.teams.length} teams · {pendingRestore.players.length} players · {pendingRestore.deliveries.length} ball events
            </p>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setRestoreMode('merge')}
                className={`min-h-[44px] rounded-xl text-xs font-semibold border ${
                  restoreMode === 'merge'
                    ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47]'
                    : 'border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                Merge with existing
              </button>
              <button
                type="button"
                onClick={() => setRestoreMode('replace')}
                className={`min-h-[44px] rounded-xl text-xs font-semibold border ${
                  restoreMode === 'replace'
                    ? 'bg-[#C02E2E] text-white border-[#C02E2E]'
                    : 'border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                Replace everything
              </button>
            </div>

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setPendingRestore(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmRestore}
                className="flex-1 min-h-[44px] rounded-xl bg-[#0E6B47] dark:bg-[#22A06B] text-white text-sm font-semibold"
              >
                Restore Now
              </button>
            </div>
          </div>
        </div>
      )}

      <ConfirmModal
        open={clearConfirmOpen}
        title="Delete all local data?"
        message="Export a JSON backup first if you want to keep your match history. This action cannot be undone."
        confirmLabel="Delete Everything"
        destructive
        onConfirm={handleClearAll}
        onCancel={() => setClearConfirmOpen(false)}
      />
    </div>
  );
};
