import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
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
  getDatabaseErrorMessage,
  previewBackupRestore,
  restoreBackupPayload,
  validateBackupPayload,
} from '../db/database';
import {
  validateBackupFileSize,
  type ConflictPolicy,
  type RestoreMode,
  type RestorePreviewSummary,
} from '../utils/backup';
import { loadSampleClubData } from '../db/seed';
import { PWAInstallButton } from './PWAInstallButton';
import { ConfirmModal } from './ConfirmModal';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface DataSettingsViewProps {
  counts: { players: number; teams: number; matches: number; deliveries: number };
  theme: ThemeMode;
  onToggleTheme: () => void;
}

const POLICY_DESCRIPTIONS: Record<ConflictPolicy, { label: string; help: string }> = {
  newest: {
    label: 'Newest',
    help: 'Uses updatedAt to keep whichever record is newer. Ties keep your local record. Conflicting matches keep or replace their complete delivery stream.',
  },
  skip: {
    label: 'Skip',
    help: 'Adds only new records. Existing local players, teams, matches, and delivery streams remain untouched.',
  },
  overwrite: {
    label: 'Overwrite',
    help: 'Incoming backup records replace matching local records. Conflicting matches replace their complete delivery stream.',
  },
};

export const DataSettingsView: React.FC<DataSettingsViewProps> = ({
  counts,
  theme,
  onToggleTheme,
}) => {
  const { isStandalone, isInstalled } = usePWAInstall();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [statusMessage, setStatusMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [pendingRestore, setPendingRestore] = useState<{
    payload: BackupPayload;
    sourceSchemaVersion?: number;
    migratedFrom?: number;
  } | null>(null);
  const [restoreMode, setRestoreMode] = useState<RestoreMode>('merge');
  const [conflictPolicy, setConflictPolicy] = useState<ConflictPolicy>('newest');
  const [restorePreview, setRestorePreview] = useState<RestorePreviewSummary | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);

  useEffect(() => {
    if (!pendingRestore) {
      setRestorePreview(null);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    let cancelled = false;
    setPreviewLoading(true);
    setPreviewError(null);

    previewBackupRestore(pendingRestore.payload, restoreMode, conflictPolicy)
      .then((res) => {
        if (cancelled) return;
        if (!res.valid || !res.preview) {
          setRestorePreview(null);
          setPreviewError(res.error || 'Backup cannot be restored in this mode.');
        } else {
          setRestorePreview(res.preview);
          setPreviewError(null);
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setRestorePreview(null);
        setPreviewError(getDatabaseErrorMessage(err, 'Could not analyze backup conflicts.'));
      })
      .finally(() => {
        if (!cancelled) setPreviewLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [pendingRestore, restoreMode, conflictPolicy]);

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

    const sizeCheck = validateBackupFileSize(file.size);
    if (!sizeCheck.valid) {
      setPendingRestore(null);
      setStatusMessage({ type: 'err', text: sizeCheck.error || 'Backup file is too large.' });
      return;
    }

    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const validation = validateBackupPayload(parsed);
      if (!validation.valid || !validation.payload) {
        setPendingRestore(null);
        setStatusMessage({ type: 'err', text: validation.error || 'Invalid backup file.' });
        return;
      }
      // Always reset restore mode & conflict policy for every newly selected file
      setRestoreMode('merge');
      setConflictPolicy('newest');
      setPendingRestore({
        payload: validation.payload,
        sourceSchemaVersion: validation.sourceSchemaVersion,
        migratedFrom: validation.migratedFrom,
      });
      setStatusMessage(null);
    } catch {
      setPendingRestore(null);
      setStatusMessage({ type: 'err', text: 'Could not read JSON file. Please check the file format.' });
    }
  };

  const handleConfirmRestore = async () => {
    if (!pendingRestore || isRestoring || previewLoading || previewError) return;
    setIsRestoring(true);
    try {
      const summary = await restoreBackupPayload(
        pendingRestore.payload,
        restoreMode,
        conflictPolicy
      );
      if (restoreMode === 'replace') {
        setStatusMessage({
          type: 'ok',
          text: `Replaced local data with ${summary.matchesToWrite} matches, ${summary.teamsToWrite} teams, ${summary.playersToWrite} players, and ${summary.deliveriesToWrite} ball events.`,
        });
      } else {
        setStatusMessage({
          type: 'ok',
          text: `Merged backup (${POLICY_DESCRIPTIONS[conflictPolicy].label} policy): wrote ${summary.matchesToWrite} matches, ${summary.teamsToWrite} teams, ${summary.playersToWrite} players, and ${summary.deliveriesToWrite} ball events; kept ${summary.matchesSkipped} matches and ${summary.playersSkipped} players unchanged.`,
        });
      }
      setPendingRestore(null);
    } catch (err) {
      const msg =
        err instanceof Error && err.message
          ? getDatabaseErrorMessage(err, `${err.message} Local database unchanged.`)
          : getDatabaseErrorMessage(err, 'Restore failed. Local database unchanged.');
      setStatusMessage({ type: 'err', text: msg });
      setPendingRestore(null);
    } finally {
      setIsRestoring(false);
    }
  };

  const handleLoadSample = async () => {
    try {
      const result = await loadSampleClubData();
      setStatusMessage({
        type: 'ok',
        text:
          result.playersAdded === 0 && result.teamsAdded === 0 && result.matchesAdded === 0
            ? 'Sample records already exist locally; nothing was overwritten.'
            : `Sample data added: ${result.playersAdded} players, ${result.teamsAdded} teams, ${result.matchesAdded} match (existing records preserved).`,
      });
    } catch (err) {
      setStatusMessage({
        type: 'err',
        text: getDatabaseErrorMessage(err, 'Could not load sample data.'),
      });
    }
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

        {!isStandalone && !isInstalled && (
          <div className="p-5 flex items-center justify-between gap-4 flex-wrap">
            <div>
              <h2 className="text-sm font-semibold">Install Offline App</h2>
              <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
                Add Crease to your home screen for full offline scoring
              </p>
            </div>
            <PWAInstallButton />
          </div>
        )}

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
          onClick={() => !isRestoring && setPendingRestore(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-6 pb-8 sm:pb-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div>
              <h3 className="font-display text-2xl font-bold">Restore Backup</h3>
              <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-1">
                Exported {pendingRestore.payload.exportedAt.slice(0, 10)} · Schema v{pendingRestore.sourceSchemaVersion ?? pendingRestore.payload.schemaVersion}
                {pendingRestore.migratedFrom ? ` (migrated v${pendingRestore.migratedFrom} → v${pendingRestore.payload.schemaVersion})` : ''}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => setRestoreMode('merge')}
                className={`min-h-[44px] rounded-xl text-xs font-semibold border disabled:opacity-60 ${
                  restoreMode === 'merge'
                    ? 'bg-[#0E6B47] dark:bg-[#22A06B] text-white border-[#0E6B47]'
                    : 'border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                Merge with existing
              </button>
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => setRestoreMode('replace')}
                className={`min-h-[44px] rounded-xl text-xs font-semibold border disabled:opacity-60 ${
                  restoreMode === 'replace'
                    ? 'bg-[#C02E2E] text-white border-[#C02E2E]'
                    : 'border-[#DFE4E1] dark:border-[#23302A]'
                }`}
              >
                Replace everything
              </button>
            </div>

            {restoreMode === 'merge' && (
              <div className="space-y-2">
                <div className="text-xs font-semibold text-[#111815] dark:text-[#F1F5F3]">
                  Conflict policy
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(['newest', 'skip', 'overwrite'] as ConflictPolicy[]).map((policy) => (
                    <button
                      key={policy}
                      type="button"
                      disabled={isRestoring}
                      onClick={() => setConflictPolicy(policy)}
                      className={`min-h-[40px] rounded-xl text-xs font-semibold border disabled:opacity-60 ${
                        conflictPolicy === policy
                          ? 'bg-[#0E6B47]/12 dark:bg-[#22A06B]/20 text-[#0E6B47] dark:text-[#22A06B] border-[#0E6B47] dark:border-[#22A06B]'
                          : 'border-[#DFE4E1] dark:border-[#23302A]'
                      }`}
                    >
                      {POLICY_DESCRIPTIONS[policy].label}
                    </button>
                  ))}
                </div>
                <p className="text-xs text-[#526059] dark:text-[#8FA098] leading-relaxed">
                  {POLICY_DESCRIPTIONS[conflictPolicy].help}
                </p>
              </div>
            )}

            {previewLoading && (
              <div className="rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] p-3 text-xs text-[#526059] dark:text-[#8FA098]">
                Checking local records for conflicts...
              </div>
            )}

            {previewError && (
              <div
                role="alert"
                className="rounded-xl bg-[#C02E2E]/12 text-[#C02E2E] dark:text-[#EF5350] p-3 text-xs font-medium flex items-start gap-2"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{previewError}</span>
              </div>
            )}

            {!previewLoading && !previewError && restorePreview && (
              <div className="rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] p-3.5 space-y-2">
                <div className="text-xs font-semibold text-[#111815] dark:text-[#F1F5F3]">
                  {restoreMode === 'replace' ? 'Replace preview' : 'Merge preview'}
                </div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {[
                    {
                      label: 'Matches',
                      newCount: restorePreview.newMatches,
                      conflicts: restorePreview.conflictingMatches,
                    },
                    {
                      label: 'Ball events',
                      newCount: restorePreview.newDeliveries,
                      conflicts: restorePreview.conflictingDeliveries,
                    },
                    {
                      label: 'Teams',
                      newCount: restorePreview.newTeams,
                      conflicts: restorePreview.conflictingTeams,
                    },
                    {
                      label: 'Players',
                      newCount: restorePreview.newPlayers,
                      conflicts: restorePreview.conflictingPlayers,
                    },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-lg bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] px-2.5 py-2"
                    >
                      <div className="font-semibold">{item.label}</div>
                      <div className="text-[#526059] dark:text-[#8FA098] mt-0.5">
                        {restoreMode === 'replace'
                          ? `${item.newCount} incoming`
                          : `${item.newCount} new · ${item.conflicts} conflict${item.conflicts === 1 ? '' : 's'}`}
                      </div>
                    </div>
                  ))}
                </div>
                {restoreMode === 'merge' && restorePreview.conflictingMatches > 0 && (
                  <p className="text-xs text-[#526059] dark:text-[#8FA098]">
                    Conflicting matches use complete delivery streams: {restorePreview.matchChoices.incoming} incoming, {restorePreview.matchChoices.local} kept local.
                  </p>
                )}
              </div>
            )}

            <div className="flex gap-2.5 pt-2">
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => setPendingRestore(null)}
                className="flex-1 min-h-[44px] rounded-xl border border-[#DFE4E1] dark:border-[#23302A] text-sm font-medium disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isRestoring || previewLoading || Boolean(previewError)}
                onClick={handleConfirmRestore}
                className={`flex-1 min-h-[44px] rounded-xl text-white text-sm font-semibold disabled:opacity-50 ${
                  restoreMode === 'replace' ? 'bg-[#C02E2E]' : 'bg-[#0E6B47] dark:bg-[#22A06B]'
                }`}
              >
                {isRestoring ? 'Restoring...' : 'Restore Now'}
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
