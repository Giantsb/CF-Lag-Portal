
import React, { useState, useEffect } from 'react';
import { 
  XIcon, 
  CalendarIcon, 
  ClockIcon, 
  AlertCircleIcon, 
  CheckCircleIcon,
  PauseCircleIcon,
  InfoIcon
} from './Icons';
import { MemberData, PauseStatus } from '../types';
import { WOD_SCRIPT_URL, SCRIPT_URL } from '../constants';
import { getPauseStatus } from '../services/membershipService';
import { setCachedPauseStatus } from '../utils/cache';
import { resolveEffectivePauseStatus } from '../utils/pauseStatus';
import { addDays, differenceInDays, format, isAfter, isBefore, isValid, parseISO, startOfDay, startOfToday, subDays } from 'date-fns';

const MIN_PAUSE_DAYS = 14;

const getMaxPauseDays = (packageStr?: string, durationStr?: string): number => {
  const combined = `${packageStr || ''} ${durationStr || ''}`.toLowerCase();
  if (combined.includes('12') || combined.includes('year') || combined.includes('annual')) return 25;
  if (combined.includes('6') || (combined.includes('3') && !combined.includes('3x'))) return 20;
  return 14;
};

interface PauseMembershipFormProps {
  member: MemberData;
  onClose: () => void;
  onStatusChange?: (status: PauseStatus, date?: string, denialNote?: string) => void;
}

const REASONS = ['Travel', 'Medical', 'Work', 'Other'];

const PauseMembershipForm: React.FC<PauseMembershipFormProps> = ({ member, onClose, onStatusChange }) => {
  const [status, setStatus] = useState<PauseStatus>('None');
  const [denialNote, setDenialNote] = useState<string>('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  // Form State
  const [formData, setFormData] = useState({
    start: '',
    end: '',
    reason: 'Travel',
    email: (member.email && member.email !== 'N/A') ? member.email : ''
  });

  const today = startOfToday();
  const rawExp = (member.expirationDate || '').trim();
  const parsedIsoExp = rawExp && rawExp !== 'N/A' ? parseISO(rawExp) : null;
  const expDate =
    parsedIsoExp && isValid(parsedIsoExp)
      ? startOfDay(parsedIsoExp)
      : rawExp && rawExp !== 'N/A'
        ? startOfDay(new Date(rawExp))
        : null;
  const hasValidExpDate = Boolean(expDate && isValid(expDate));
  const diffDays = hasValidExpDate && expDate ? differenceInDays(expDate, today) : null;
  const isRestricted = diffDays !== null && diffDays < 14;

  const maxPauseDays = getMaxPauseDays(member.package, member.duration);
  const startMinDateStr = format(today, 'yyyy-MM-dd');
  const maxAllowedStartDate =
    hasValidExpDate && expDate && !isRestricted
      ? subDays(expDate, MIN_PAUSE_DAYS - 1)
      : null;
  const startMaxDateStr = maxAllowedStartDate
    ? format(maxAllowedStartDate, 'yyyy-MM-dd')
    : undefined;

  const getEffectiveMaxEndDate = (startDate: Date): Date => {
    const maxByPlan = addDays(startDate, maxPauseDays - 1);
    if (hasValidExpDate && expDate && isBefore(expDate, maxByPlan)) {
      return expDate;
    }
    return maxByPlan;
  };

  const parsedFormStart = formData.start ? parseISO(formData.start) : null;
  const hasValidFormStart = Boolean(parsedFormStart && isValid(parsedFormStart));
  const endMinDateStr = hasValidFormStart && parsedFormStart
    ? format(addDays(parsedFormStart, MIN_PAUSE_DAYS - 1), 'yyyy-MM-dd')
    : undefined;
  const endMaxDateStr = hasValidFormStart && parsedFormStart
    ? format(getEffectiveMaxEndDate(parsedFormStart), 'yyyy-MM-dd')
    : undefined;

  const handleStartDateChange = (nextStart: string) => {
    setError(null);
    if (!nextStart) {
      setFormData((prev) => ({ ...prev, start: '', end: '' }));
      return;
    }

    const nextStartDate = parseISO(nextStart);
    let nextEnd = formData.end;
    if (isValid(nextStartDate) && nextEnd) {
      const minEnd = format(addDays(nextStartDate, MIN_PAUSE_DAYS - 1), 'yyyy-MM-dd');
      const maxEnd = format(getEffectiveMaxEndDate(nextStartDate), 'yyyy-MM-dd');
      if (nextEnd < minEnd || nextEnd > maxEnd) {
        nextEnd = '';
      }
    }

    setFormData((prev) => ({ ...prev, start: nextStart, end: nextEnd }));
  };

  const parsedFormEnd = formData.end ? parseISO(formData.end) : null;
  const hasValidFormEnd = Boolean(parsedFormEnd && isValid(parsedFormEnd));
  const selectedInclusiveDays =
    hasValidFormStart && hasValidFormEnd && parsedFormStart && parsedFormEnd
      ? differenceInDays(parsedFormEnd, parsedFormStart) + 1
      : null;
  const isStartOutOfRange =
    hasValidFormStart &&
    parsedFormStart !== null &&
    (isBefore(parsedFormStart, today) ||
      (maxAllowedStartDate !== null && isAfter(parsedFormStart, maxAllowedStartDate)));
  const isEndAfterExpiry =
    hasValidFormEnd &&
    parsedFormEnd !== null &&
    hasValidExpDate &&
    expDate !== null &&
    isAfter(parsedFormEnd, expDate);
  const isDurationOutOfRange =
    selectedInclusiveDays !== null &&
    (selectedInclusiveDays < MIN_PAUSE_DAYS || selectedInclusiveDays > maxPauseDays);
  const isDateSelectionInvalid = isStartOutOfRange || isEndAfterExpiry || isDurationOutOfRange;

  const durationRangeLabel =
    maxPauseDays === MIN_PAUSE_DAYS
      ? `${MIN_PAUSE_DAYS} days inclusive`
      : `${MIN_PAUSE_DAYS}–${maxPauseDays} days inclusive`;
  const expiryHintSuffix =
    hasValidExpDate && expDate ? `, ending on or before ${format(expDate, 'd MMM yyyy')}` : '';
  const startDatePromptSuffix = !hasValidFormStart ? ' · Pick a start date first' : '';
  const pauseDateHint = `${durationRangeLabel}${expiryHintSuffix}${startDatePromptSuffix}`;

  const dateValidationWarning = isRestricted
    ? null
    : hasValidFormStart && parsedFormStart && isBefore(parsedFormStart, today)
      ? 'Start date cannot be in the past.'
      : maxAllowedStartDate && hasValidFormStart && parsedFormStart && isAfter(parsedFormStart, maxAllowedStartDate)
        ? `Start date must leave at least ${MIN_PAUSE_DAYS} days (inclusive) before your expiry date.`
        : isEndAfterExpiry && expDate
          ? `End date cannot be after your expiry date (${format(expDate, 'd MMM yyyy')}).`
          : selectedInclusiveDays !== null && selectedInclusiveDays < 1
            ? 'End date must be on or after the start date.'
            : isDurationOutOfRange && selectedInclusiveDays !== null
              ? maxPauseDays === MIN_PAUSE_DAYS
                ? `Selected pause is ${selectedInclusiveDays} ${selectedInclusiveDays === 1 ? 'day' : 'days'}; your plan allows exactly ${MIN_PAUSE_DAYS} days (inclusive).`
                : `Selected pause is ${selectedInclusiveDays} ${selectedInclusiveDays === 1 ? 'day' : 'days'}; your plan allows ${MIN_PAUSE_DAYS}–${maxPauseDays} days (inclusive).`
              : null;

  useEffect(() => {
    const fetchStatus = async () => {
      try {
        const result = await getPauseStatus(member.phone);
        if (result.status !== 'Error') {
          const dateStr = result.date || '';
          const effectiveStatus = resolveEffectivePauseStatus(result.status, dateStr) as PauseStatus;
          const nextDenialNote = effectiveStatus === 'Denied' ? (result.denialNote || '') : '';
          setStatus(effectiveStatus);
          setDenialNote(nextDenialNote);
          setCachedPauseStatus(member.phone, { status: effectiveStatus, date: dateStr, denialNote: nextDenialNote });
          onStatusChange?.(effectiveStatus, dateStr, nextDenialNote);
        }
      } catch (err) {
        console.error('Failed to fetch pause status:', err);
      } finally {
        setLoading(false);
      }
    };

    fetchStatus();
  }, [member.phone]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isRestricted) return;

    if (!formData.start || !formData.end) {
      setError('Please select both start and end dates.');
      return;
    }

    if (!formData.email) {
      setError('Please provide your email address for notifications.');
      return;
    }

    const startDate = parseISO(formData.start);
    const endDate = parseISO(formData.end);

    if (isBefore(startDate, today)) {
      setError('Start date cannot be in the past.');
      return;
    }

    if (isBefore(endDate, startDate)) {
      setError('End date must be after the start date.');
      return;
    }

    if (maxAllowedStartDate && isAfter(startDate, maxAllowedStartDate)) {
      return;
    }

    if (hasValidExpDate && expDate && isAfter(endDate, expDate)) {
      return;
    }

    const inclusiveDays = differenceInDays(endDate, startDate) + 1;
    if (inclusiveDays < MIN_PAUSE_DAYS || inclusiveDays > maxPauseDays) {
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      const phone = String(member.phone ?? '').replace(/[\s\-\(\)]/g, '');
      const response = await fetch(WOD_SCRIPT_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain' },
        body: JSON.stringify({
          mode: 'pauseRequest',
          userId: phone,
          name: `${member.firstName} ${member.lastName}`,
          email: formData.email,
          start: formData.start,
          end: formData.end,
          reason: formData.reason
        })
      });

      const result = await response.json();
      if (result.success) {
        const submittedAt = new Date().toISOString();
        setSuccess(true);
        setStatus('Pending');
        setDenialNote('');
        setCachedPauseStatus(member.phone, { status: 'Pending', date: submittedAt, denialNote: '' });
        onStatusChange?.('Pending', submittedAt, '');
      } else {
        setError(result.message || 'Failed to submit request.');
      }
    } catch (err) {
      setError('Connection error. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center p-12">
        <div className="w-10 h-10 border-4 border-brand-accent/20 border-t-brand-accent rounded-full animate-spin mb-4" />
        <p className="text-brand-textSecondary text-sm font-bold">Checking Status...</p>
      </div>
    );
  }

  return (
    <div className="animate-scaleIn">
      <div className="flex justify-between items-center mb-6">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-brand-accent/10 rounded-xl text-brand-accent">
            <PauseCircleIcon className="w-6 h-6" />
          </div>
          <h3 className="font-black text-xl tracking-tight">Pause Membership</h3>
        </div>
        <button onClick={onClose} className="p-2 bg-brand-surface rounded-full hover:text-brand-accent transition-colors">
          <XIcon className="w-5 h-5" />
        </button>
      </div>

      {status === 'Approved' ? (
        <div className="bg-brand-success/10 border border-brand-success/30 p-8 rounded-3xl text-center space-y-4">
          <div className="w-16 h-16 bg-brand-success/20 rounded-full flex items-center justify-center mx-auto text-brand-success">
            <CheckCircleIcon className="w-10 h-10" />
          </div>
          <h4 className="text-brand-success font-black text-xl">Request Approved</h4>
          <p className="text-brand-textSecondary text-sm leading-relaxed">
            Your membership pause has been approved and your expiration date has been updated on your dashboard.
          </p>
          <button onClick={onClose} className="w-full bg-brand-success text-white font-bold py-3 rounded-2xl">
            Great, thanks!
          </button>
        </div>
      ) : status === 'Pending' ? (
        <div className="bg-brand-accent/5 border border-brand-accent/20 p-8 rounded-3xl text-center space-y-4">
          <div className="w-16 h-16 bg-brand-accent/10 rounded-full flex items-center justify-center mx-auto text-brand-accent animate-pulse">
            <ClockIcon className="w-10 h-10" />
          </div>
          <h4 className="text-brand-accent font-black text-xl tracking-tight uppercase">Request Under Review</h4>
          <p className="text-brand-textSecondary text-sm leading-relaxed">
            We've received your pause request! Our team is currently reviewing it. You'll see the update here once processed.
          </p>
          <div className="pt-4">
            <button onClick={onClose} className="text-brand-textSecondary text-xs font-black uppercase tracking-widest hover:text-brand-textPrimary transition-colors">
              Close Window
            </button>
          </div>
        </div>
      ) : (
        <>
          {status === 'Denied' && (
            <div className="bg-brand-danger/10 border border-brand-danger/25 p-4 rounded-2xl mb-4 flex gap-3 items-start">
              <AlertCircleIcon className="w-5 h-5 text-brand-danger shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1 space-y-1">
                <p className="text-brand-danger font-bold text-xs uppercase tracking-wider">Previous Request Denied</p>
                {denialNote ? (
                  <p className="text-brand-textPrimary text-xs leading-relaxed break-words">
                    {denialNote}
                  </p>
                ) : (
                  <p className="text-brand-textSecondary text-xs leading-relaxed">
                    Your previous pause request was denied.
                  </p>
                )}
                {!isRestricted && (
                  <p className="text-brand-textSecondary text-[11px] leading-snug pt-0.5">
                    You can submit a new request below.
                  </p>
                )}
              </div>
            </div>
          )}

          {isRestricted ? (
            <div className="bg-brand-danger/10 border border-brand-danger/20 p-6 rounded-2xl mb-6 flex gap-4">
              <AlertCircleIcon className="w-6 h-6 text-brand-danger shrink-0" />
              <div>
                <p className="text-brand-danger font-bold text-sm">Requests Unavailable</p>
                <p className="text-brand-textSecondary text-xs mt-1">
                  Pause requests cannot be submitted when your membership expires in less than 2 weeks ({member.expirationDate}).
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-brand-surface border border-brand-border p-4 rounded-2xl mb-6 flex gap-3 items-start">
               <InfoIcon className="w-5 h-5 text-brand-accent shrink-0 mt-0.5" />
               <div className="text-[11px] text-brand-textSecondary leading-relaxed font-medium space-y-1.5">
                 <p>Submitting this form does not instantly pause your membership. Our staff will review your request according to the gym policy.</p>
                 {member.package?.toLowerCase().includes('weekend') && (
                   <p className="text-amber-500/90 font-medium border-t border-brand-border/40 pt-1.5">
                     <strong>Weekend Package Note:</strong> Clients on the Weekend monthly plan are generally not eligible to pause subscriptions unless paid for multiple months in advance (reviewed on a case-by-case basis).
                   </p>
                 )}
               </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className={`space-y-4 ${isRestricted ? 'opacity-50 pointer-events-none' : ''}`}>
            <div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-[10px] font-black text-brand-textSecondary uppercase tracking-widest mb-2 ml-1">
                    Start Date
                  </label>
                  <div className="relative">
                    <input
                      type="date"
                      required
                      min={startMinDateStr}
                      max={startMaxDateStr}
                      value={formData.start}
                      onChange={(e) => handleStartDateChange(e.target.value)}
                      className="w-full bg-brand-input border border-brand-border rounded-xl px-4 py-3 text-sm text-brand-textPrimary focus:ring-2 focus:ring-brand-accent outline-none transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-[10px] font-black text-brand-textSecondary uppercase tracking-widest mb-2 ml-1">
                    End Date
                  </label>
                  <div className="relative">
                    <input
                      type="date"
                      required
                      disabled={!hasValidFormStart || isRestricted}
                      min={endMinDateStr}
                      max={endMaxDateStr}
                      value={formData.end}
                      onChange={(e) => {
                        setError(null);
                        setFormData({ ...formData, end: e.target.value });
                      }}
                      className="w-full bg-brand-input border border-brand-border rounded-xl px-4 py-3 text-sm text-brand-textPrimary focus:ring-2 focus:ring-brand-accent outline-none transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </div>
                </div>
              </div>
              {!isRestricted && (
                <p className="text-[10px] font-medium text-yellow-600 dark:text-yellow-400 mt-1.5 ml-1 leading-relaxed">
                  {pauseDateHint}
                </p>
              )}
              {dateValidationWarning && (
                <p className="text-brand-danger text-[11px] font-semibold bg-brand-danger/10 px-3 py-2 rounded-xl border border-brand-danger/20 mt-2">
                  {dateValidationWarning}
                </p>
              )}
            </div>

            <div>
              <label className="block text-[10px] font-black text-brand-textSecondary uppercase tracking-widest mb-2 ml-1">
                Email Address
              </label>
              <input
                type="email"
                required
                placeholder="email@example.com"
                value={formData.email}
                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                className="w-full bg-brand-input border border-brand-border rounded-xl px-4 py-3 text-sm text-brand-textPrimary focus:ring-2 focus:ring-brand-accent outline-none transition-all"
              />
              <p className="text-[10px] text-brand-textSecondary mt-1 ml-1">Used for approval/denial notifications.</p>
            </div>

            <div>
              <label className="block text-[10px] font-black text-brand-textSecondary uppercase tracking-widest mb-2 ml-1">
                Reason for Pause
              </label>
              <select
                value={formData.reason}
                onChange={(e) => setFormData({ ...formData, reason: e.target.value })}
                className="w-full bg-brand-input border border-brand-border rounded-xl px-4 py-3 text-sm text-brand-textPrimary focus:ring-2 focus:ring-brand-accent outline-none appearance-none transition-all"
              >
                {REASONS.map(r => <option key={r} value={r}>{r}</option>)}
              </select>
            </div>

            {error && (
              <p className="text-brand-danger text-xs font-bold text-center bg-brand-danger/10 py-2 rounded-lg border border-brand-danger/20">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || isRestricted || isDateSelectionInvalid}
              className="w-full bg-brand-accent text-brand-accentText font-black py-4 rounded-2xl hover:bg-brand-accentHover transition-all shadow-lg shadow-brand-accent/20 disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] mt-2"
            >
              {submitting ? 'SUBMITTING...' : 'SUBMIT PAUSE REQUEST'}
            </button>
          </form>
        </>
      )}
    </div>
  );
};

export default PauseMembershipForm;
