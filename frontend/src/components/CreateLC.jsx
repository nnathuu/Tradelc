import { useState } from "react";
import { parseUnits } from "viem";
import { LC, send, errMsg } from "../lc";

export default function CreateLC({ refresh, logTx }) {
  const [f, setF] = useState({ exporter: "", amount: "1000", expiry: "", terms: "CIF, Incoterms 2020; chứng từ: Invoice, B/L, Packing List" });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setMsg("");
    try {
      const expiry = BigInt(Math.floor(new Date(f.expiry).getTime() / 1000));
      const hash = await send(LC, "requestLC", [f.exporter, parseUnits(f.amount, 6), expiry, f.terms]);
      logTx("requestLC", hash);
      setMsg("✔ Đã gửi yêu cầu mở L/C. Tx: " + hash);
      await refresh();
    } catch (err) { setMsg("✖ " + errMsg(err)); }
    finally { setBusy(false); }
  };

  return (
    <form onSubmit={submit} className="card">
      <h2>Importer: Tạo yêu cầu mở L/C</h2>
      <label>Địa chỉ Exporter <input value={f.exporter} onChange={set("exporter")} placeholder="0x..." required /></label>
      <label>Số tiền (tUSD) <input type="number" min="1" value={f.amount} onChange={set("amount")} required /></label>
      <label>Hạn L/C <input type="datetime-local" value={f.expiry} onChange={set("expiry")} required /></label>
      <label>Điều kiện / điều khoản <textarea value={f.terms} onChange={set("terms")} required /></label>
      <button disabled={busy}>{busy ? "Đang gửi..." : "Gửi yêu cầu"}</button>
      {msg && <p>{msg}</p>}
    </form>
  );
}