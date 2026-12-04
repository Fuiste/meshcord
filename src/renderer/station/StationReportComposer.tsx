import { useRef, useState } from 'react';

import {
  chatPacketBudget,
  reportDraft,
  reportLabels,
  reportSeverities,
} from '../../shared/mecp/reportDraft';
import { StationIcon } from './StationIcon';

export function StationReportComposer({
  draft,
  direct,
  radioName,
  apply,
}: {
  draft: string;
  direct: boolean;
  radioName?: string;
  apply: (value: string) => void;
}) {
  const panel = useRef<HTMLDetailsElement>(null);
  const [severity, setSeverity] = useState(3);
  const [codes, setCodes] = useState<string[]>([]);
  const [details, setDetails] = useState('');
  const [choice, setChoice] = useState('');
  const budget = chatPacketBudget(direct, radioName);
  const report = reportDraft(severity, codes, details, budget);
  return (
    <details
      className="report-composer"
      ref={panel}
      onToggle={(e) => {
        if (e.currentTarget.open) {
          setSeverity(3);
          setCodes([]);
          setChoice('');
          setDetails(draft);
        }
      }}
    >
      <summary title="compose incident report" aria-label="compose incident report">
        <StationIcon name="report" />
      </summary>
      <div className="report-fields">
        <label>
          severity
          <select
            value={severity}
            onChange={(e) => {
              setSeverity(Number(e.target.value));
            }}
          >
            {reportSeverities.map((label, index) => (
              <option key={label} value={index}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label>
          report code
          <select
            value={choice}
            onChange={(e) => {
              const code = e.target.value;
              setChoice('');
              if (code && !codes.includes(code)) setCodes([...codes, code]);
            }}
          >
            <option value="">add a code…</option>
            {Object.entries(reportLabels.categories).map(([prefix, category]) => (
              <optgroup label={category.name} key={prefix}>
                {Object.entries(reportLabels.codes)
                  .filter(([code]) => code.startsWith(prefix))
                  .map(([code, label]) => (
                    <option value={code} key={code} disabled={codes.includes(code)}>
                      {code} · {label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        {!!codes.length && (
          <div className="report-codes" aria-label="selected report codes">
            {codes.map((code) => (
              <button
                key={code}
                type="button"
                aria-label={'remove ' + code}
                onClick={() => {
                  setCodes(codes.filter((c) => c !== code));
                }}
              >
                {code} ×
              </button>
            ))}
          </div>
        )}
        <label>
          details
          <input
            type="text"
            value={details}
            onChange={(e) => {
              setDetails(e.target.value);
            }}
          />
        </label>
        {codes.length > 0 && <output>{report.text}</output>}
        <div className="report-actions">
          <span>
            {report.bytes} / {report.limit} bytes
            {codes.length && report.error ? ' · ' + report.error : ''}
          </span>
          <button
            type="button"
            disabled={!!report.error}
            onClick={() => {
              apply(report.text);
              if (panel.current) panel.current.open = false;
            }}
          >
            use report as draft
          </button>
        </div>
      </div>
    </details>
  );
}
