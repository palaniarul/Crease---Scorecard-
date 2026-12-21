import React from 'react';
import { Lock } from 'lucide-react';
import type { DismissalRuleSet, MatchConfig } from '../types/cricket';
import { DELIVERY_RUNS_MAX, getEffectiveMatchConfig } from '../engine/scoring';
import {
  MAX_BALLS_PER_OVER,
  MAX_OVERS_PER_INNINGS,
  MAX_PLAYERS_PER_SIDE,
} from '../utils/scoringUi';

interface MatchRulesEditorProps {
  value: MatchConfig;
  onChange: (next: MatchConfig) => void;
  readOnly?: boolean;
  disabled?: boolean;
  lockReason?: string | null;
  minPlayersPerSide?: number;
}

const DISMISSAL_TOGGLES: Array<{ key: keyof DismissalRuleSet; label: string; hint?: string }> = [
  { key: 'bowled', label: 'Bowled' },
  { key: 'caught', label: 'Caught', hint: 'Includes caught & bowled' },
  { key: 'lbw', label: 'LBW' },
  { key: 'run-out', label: 'Run Out' },
  { key: 'stumped', label: 'Stumped' },
  { key: 'hit-wicket', label: 'Hit Wicket' },
  { key: 'obstructing-field', label: 'Obstructing Field' },
  { key: 'timed-out', label: 'Timed Out' },
];

export const MatchRulesEditor: React.FC<MatchRulesEditorProps> = ({
  value,
  onChange,
  readOnly = false,
  disabled = false,
  lockReason = null,
  minPlayersPerSide = 1,
}) => {
  const effective = getEffectiveMatchConfig(value);
  const locked = readOnly || disabled;

  const update = (patch: Partial<MatchConfig>) => {
    if (locked) return;
    onChange({
      ...effective,
      ...patch,
      allowedDismissals: patch.allowedDismissals
        ? { ...effective.allowedDismissals, ...patch.allowedDismissals }
        : { ...effective.allowedDismissals },
    });
  };

  const toggleDismissal = (key: keyof DismissalRuleSet, checked: boolean) => {
    update({
      allowedDismissals: {
        ...effective.allowedDismissals,
        [key]: checked,
      },
    });
  };

  const numValue = (n: number | undefined): string | number =>
    n === undefined || !Number.isFinite(n) ? '' : n;

  return (
    <div className="space-y-5">
      {readOnly && lockReason && (
        <div
          role="status"
          className="rounded-xl bg-[#B45309]/10 border border-[#B45309]/30 px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#92400E] dark:text-[#FBBF24]"
        >
          <Lock className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{lockReason}</span>
        </div>
      )}

      {/* Format & Limits */}
      <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 sm:p-5 space-y-4">
        <div>
          <h3 className="font-display text-lg font-bold text-[#111815] dark:text-[#F1F5F3]">
            Format &amp; Limits
          </h3>
          <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
            Controls innings length, squad cap, and all-out wicket limit.
          </p>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
              Overs / innings
            </label>
            <input
              type="number"
              min={1}
              max={MAX_OVERS_PER_INNINGS}
              step={1}
              disabled={locked}
              value={numValue(effective.oversPerInnings)}
              onChange={(e) =>
                update({
                  oversPerInnings: e.target.value === '' ? Number.NaN : Number(e.target.value),
                })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
              Balls / over
            </label>
            <input
              type="number"
              min={1}
              max={MAX_BALLS_PER_OVER}
              step={1}
              disabled={locked}
              value={numValue(effective.ballsPerOver)}
              onChange={(e) =>
                update({
                  ballsPerOver: e.target.value === '' ? Number.NaN : Number(e.target.value),
                })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
              Players / side
            </label>
            <input
              type="number"
              min={Math.max(1, minPlayersPerSide)}
              max={MAX_PLAYERS_PER_SIDE}
              step={1}
              disabled={locked}
              value={numValue(effective.playersPerSide)}
              onChange={(e) =>
                update({
                  playersPerSide: e.target.value === '' ? Number.NaN : Number(e.target.value),
                })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
              Max overs / bowler
            </label>
            <input
              type="number"
              min={1}
              max={MAX_OVERS_PER_INNINGS}
              step={1}
              disabled={locked}
              value={numValue(effective.maxOversPerBowler)}
              placeholder="No limit"
              onChange={(e) =>
                update({
                  maxOversPerBowler:
                    e.target.value.trim() === '' ? undefined : Number(e.target.value),
                })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num disabled:opacity-60"
            />
          </div>
          <div className="col-span-2 sm:col-span-2">
            <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
              Max wickets override (optional)
            </label>
            <input
              type="number"
              min={1}
              max={MAX_PLAYERS_PER_SIDE}
              step={1}
              disabled={locked}
              value={numValue(effective.maxWicketsOverride)}
              placeholder="Default (squad - 1, or full squad if last man)"
              onChange={(e) =>
                update({
                  maxWicketsOverride:
                    e.target.value.trim() === '' ? undefined : Number(e.target.value),
                })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num disabled:opacity-60"
            />
          </div>
        </div>

        <label className="flex items-center justify-between gap-3 min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] cursor-pointer">
          <div>
            <div className="text-sm font-medium text-[#111815] dark:text-[#F1F5F3]">
              Last man batting
            </div>
            <div className="text-[11px] text-[#526059] dark:text-[#8FA098]">
              Allows the final remaining batter to continue alone
            </div>
          </div>
          <input
            type="checkbox"
            disabled={locked}
            checked={effective.lastManBatting}
            onChange={(e) => update({ lastManBatting: e.target.checked })}
            className="w-4 h-4 accent-[#0E6B47] shrink-0 disabled:opacity-60"
          />
        </label>
      </section>

      {/* Extras & Free Hit */}
      <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 sm:p-5 space-y-4">
        <div>
          <h3 className="font-display text-lg font-bold text-[#111815] dark:text-[#F1F5F3]">
            Extras &amp; Free Hit
          </h3>
          <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
            New matches default to 0 no-ball penalty runs; adjust as needed for your format.
          </p>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
              Wide penalty (0–{DELIVERY_RUNS_MAX})
            </label>
            <input
              type="number"
              min={0}
              max={DELIVERY_RUNS_MAX}
              step={1}
              disabled={locked}
              value={numValue(effective.widePenalty)}
              onChange={(e) =>
                update({
                  widePenalty: e.target.value === '' ? 0 : Number(e.target.value),
                })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num disabled:opacity-60"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#526059] dark:text-[#8FA098] mb-1">
              No-ball penalty (0–{DELIVERY_RUNS_MAX})
            </label>
            <input
              type="number"
              min={0}
              max={DELIVERY_RUNS_MAX}
              step={1}
              disabled={locked}
              value={numValue(effective.noBallPenalty)}
              onChange={(e) =>
                update({
                  noBallPenalty: e.target.value === '' ? 0 : Number(e.target.value),
                })
              }
              className="w-full min-h-[42px] px-3 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] border border-[#DFE4E1] dark:border-[#23302A] text-sm font-mono-num disabled:opacity-60"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
          {(
            [
              {
                label: 'Free hit on no-ball',
                checked: effective.freeHitOnNoBall,
                set: (v: boolean) => update({ freeHitOnNoBall: v }),
              },
              {
                label: 'Re-bowl wides',
                checked: effective.reballWides,
                set: (v: boolean) => update({ reballWides: v }),
              },
              {
                label: 'Re-bowl no-balls',
                checked: effective.reballNoBalls,
                set: (v: boolean) => update({ reballNoBalls: v }),
              },
              {
                label: 'Allow byes',
                checked: effective.allowByes,
                set: (v: boolean) => update({ allowByes: v }),
              },
              {
                label: 'Allow leg-byes',
                checked: effective.allowLegByes,
                set: (v: boolean) => update({ allowLegByes: v }),
              },
              {
                label: 'Allow overthrows',
                checked: effective.allowOverthrows,
                set: (v: boolean) => update({ allowOverthrows: v }),
              },
              {
                label: 'Allow penalty runs',
                checked: effective.allowPenaltyRuns,
                set: (v: boolean) => update({ allowPenaltyRuns: v }),
              },
            ] as const
          ).map((item) => (
            <label
              key={item.label}
              className="flex items-center justify-between min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] cursor-pointer"
            >
              <span className="text-[#111815] dark:text-[#F1F5F3]">{item.label}</span>
              <input
                type="checkbox"
                disabled={locked}
                checked={item.checked}
                onChange={(e) => item.set(e.target.checked)}
                className="w-4 h-4 accent-[#0E6B47] shrink-0 disabled:opacity-60"
              />
            </label>
          ))}
        </div>
      </section>

      {/* Dismissals & Retirements */}
      <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 sm:p-5 space-y-4">
        <div>
          <h3 className="font-display text-lg font-bold text-[#111815] dark:text-[#F1F5F3]">
            Dismissals &amp; Retirements
          </h3>
          <p className="text-xs text-[#526059] dark:text-[#8FA098] mt-0.5">
            Disabled dismissal types are hidden from the Wicket sheet and rejected if submitted.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
          {DISMISSAL_TOGGLES.map((item) => (
            <label
              key={item.key}
              className="flex items-center justify-between gap-2 min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] cursor-pointer"
            >
              <div className="min-w-0">
                <div className="text-[#111815] dark:text-[#F1F5F3]">{item.label}</div>
                {item.hint && (
                  <div className="text-[11px] text-[#526059] dark:text-[#8FA098]">
                    {item.hint}
                  </div>
                )}
              </div>
              <input
                type="checkbox"
                disabled={locked}
                checked={effective.allowedDismissals[item.key]}
                onChange={(e) => toggleDismissal(item.key, e.target.checked)}
                className="w-4 h-4 accent-[#0E6B47] shrink-0 disabled:opacity-60"
              />
            </label>
          ))}

          <label className="flex items-center justify-between min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] cursor-pointer">
            <span className="text-[#111815] dark:text-[#F1F5F3]">Retired Hurt</span>
            <input
              type="checkbox"
              disabled={locked}
              checked={effective.allowRetiredHurt}
              onChange={(e) =>
                update({
                  allowRetiredHurt: e.target.checked,
                  allowRetiredHurtReturn: e.target.checked
                    ? effective.allowRetiredHurtReturn
                    : false,
                })
              }
              className="w-4 h-4 accent-[#0E6B47] shrink-0 disabled:opacity-60"
            />
          </label>

          <label
            className={`flex items-center justify-between min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] ${
              effective.allowRetiredHurt ? 'cursor-pointer' : 'opacity-60'
            }`}
          >
            <span className="text-[#111815] dark:text-[#F1F5F3]">Retired Hurt Return</span>
            <input
              type="checkbox"
              disabled={locked || !effective.allowRetiredHurt}
              checked={effective.allowRetiredHurt && effective.allowRetiredHurtReturn}
              onChange={(e) => update({ allowRetiredHurtReturn: e.target.checked })}
              className="w-4 h-4 accent-[#0E6B47] shrink-0 disabled:opacity-60"
            />
          </label>

          <label className="flex items-center justify-between min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] cursor-pointer">
            <span className="text-[#111815] dark:text-[#F1F5F3]">Retired Out</span>
            <input
              type="checkbox"
              disabled={locked}
              checked={effective.allowRetiredOut}
              onChange={(e) => update({ allowRetiredOut: e.target.checked })}
              className="w-4 h-4 accent-[#0E6B47] shrink-0 disabled:opacity-60"
            />
          </label>
        </div>
      </section>

      {/* Match Controls */}
      <section className="rounded-2xl bg-white dark:bg-[#131B17] border border-[#DFE4E1] dark:border-[#23302A] p-4 sm:p-5 space-y-3">
        <h3 className="font-display text-lg font-bold text-[#111815] dark:text-[#F1F5F3]">
          Match Controls
        </h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-sm">
          <label className="flex items-center justify-between min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] cursor-pointer">
            <span className="text-[#111815] dark:text-[#F1F5F3]">Allow declarations / End innings</span>
            <input
              type="checkbox"
              disabled={locked}
              checked={effective.allowDeclarations}
              onChange={(e) => update({ allowDeclarations: e.target.checked })}
              className="w-4 h-4 accent-[#0E6B47] shrink-0 disabled:opacity-60"
            />
          </label>
          <label className="flex items-center justify-between min-h-[44px] px-3.5 rounded-xl bg-[#F4F6F5] dark:bg-[#0B110E] cursor-pointer">
            <span className="text-[#111815] dark:text-[#F1F5F3]">Allow match abandonment</span>
            <input
              type="checkbox"
              disabled={locked}
              checked={effective.allowAbandonment}
              onChange={(e) => update({ allowAbandonment: e.target.checked })}
              className="w-4 h-4 accent-[#0E6B47] shrink-0 disabled:opacity-60"
            />
          </label>
        </div>
      </section>
    </div>
  );
};
