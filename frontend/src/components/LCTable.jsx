import { STATUS_VI, fmt, shortAddr, fmtTime } from "../lc";

export default function LCTable({ lcs, selectedId, onSelect }) {
  if (!lcs.length) return <p>Chưa có L/C nào.</p>;
  return (
    <table>
      <thead>
        <tr><th>ID</th><th>Importer</th><th>Exporter</th><th>Số tiền (tUSD)</th><th>Hạn</th><th>Trạng thái</th></tr>
      </thead>
      <tbody>
        {lcs.map((l) => (
          <tr key={String(l.id)} className={l.id === selectedId ? "sel" : ""} onClick={() => onSelect(l.id)}>
            <td>#{String(l.id)}</td>
            <td>{shortAddr(l.importer)}</td>
            <td>{shortAddr(l.exporter)}</td>
            <td>{fmt(l.amount)}</td>
            <td>{fmtTime(l.expiry)}</td>
            <td>{STATUS_VI[Number(l.status)]}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}