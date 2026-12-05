import { EXPLORER } from "../lc";

export default function TxLog({ txs }) {
  return (
    <div className="card">
      <h2>Nhật ký giao dịch (Sepolia)</h2>
      {txs.length === 0 ? <p>Chưa có giao dịch.</p> : (
        <table>
          <thead><tr><th>Thời gian</th><th>Thao tác</th><th>Tx hash</th></tr></thead>
          <tbody>
            {txs.map((t) => (
              <tr key={t.hash}>
                <td>{new Date(t.at).toLocaleString("vi-VN")}</td>
                <td>{t.label}</td>
                <td><a href={`${EXPLORER}/tx/${t.hash}`} target="_blank" rel="noreferrer">{t.hash}</a></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}