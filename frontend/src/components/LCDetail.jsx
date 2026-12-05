import { useCallback, useEffect, useState } from "react";
import { keccak256 } from "viem";
import { LC, TOKEN, STATUS_VI, read, send, fmt, errMsg, fmtTime, shortAddr, ipfsToHttp, uploadDoc } from "../lc";

export default function LCDetail({ lc, address, refresh, logTx }) {
  const id = lc.id;
  const me = address.toLowerCase();
  const is = (a) => a.toLowerCase() === me;
  const st = Number(lc.status);

  const isImporter = is(lc.importer);
  const isExporter = is(lc.exporter);
  const isIssuing = is(lc.issuingBank);
  const isAdvising = is(lc.advisingBank);
  const isReviewer = isIssuing || isAdvising;

  const [docs, setDocs] = useState([]);
  const [history, setHistory] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [file, setFile] = useState(null);
  const [advising, setAdvising] = useState("");
  const [note, setNote] = useState("");
  const [verify, setVerify] = useState(null);

  const load = useCallback(async () => {
    setDocs(await read(LC, "getDocuments", [id]));
    setHistory(await read(LC, "getHistory", [id]));
  }, [id]);

  useEffect(() => { load(); setMsg(""); setVerify(null); }, [load, st]);

  const run = async (label, fn) => {
    setBusy(true); setMsg("");
    try {
      const hash = await fn();
      if (hash) logTx(`${label} #${id}`, hash);
      setMsg(`✔ ${label} thành công`);
      await Promise.all([refresh(), load()]);
    } catch (e) { setMsg("✖ " + errMsg(e)); }
    finally { setBusy(false); }
  };

  // ---- Hành động ----
  const approve = () => run("approveLC", () => send(LC, "approveLC", [id, advising]));
  const reject = () => run("rejectLC", () => send(LC, "rejectLC", [id, note || "Không đạt điều kiện"]));
  const tokenApprove = () => run("approve token", () => send(TOKEN, "approve", [LC.address, lc.amount]));
  const fund = () => run("fundLC (ký quỹ)", () => send(LC, "fundLC", [id]));
  const cancel = () => run("cancelLC", () => send(LC, "cancelLC", [id]));
  const release = () => run("releasePayment", () => send(LC, "releasePayment", [id]));
  const refund = () => run("refundExpired", () => send(LC, "refundExpired", [id]));
  const review = (ok) => run(ok ? "xác nhận chứng từ" : "từ chối chứng từ", () => send(LC, "reviewDocuments", [id, ok, note || (ok ? "Chứng từ hợp lệ" : "Chứng từ không hợp lệ")]));

  const submitDoc = () => run("submitDocuments", async () => {
    if (!file) throw new Error("Chưa chọn file");
    const localHash = keccak256(new Uint8Array(await file.arrayBuffer()));
    const meta = await uploadDoc(file, id, address);       // file lưu ngoài chuỗi
    if (meta.fileHash !== localHash) throw new Error("Hash backend khác hash trình duyệt");
    return send(LC, "submitDocuments", [id, localHash, meta.uri]); // hash lên chuỗi
  });

  // YC06: tải file ngoài chuỗi, tính lại keccak256, so với hash trên chuỗi
  const verifyDoc = async () => {
    const d = docs[docs.length - 1];
    setVerify({ loading: true });
    try {
      const res = await fetch(ipfsToHttp(d.uri));
      if (!res.ok) throw new Error("Tải file lỗi: HTTP " + res.status);
      const h = keccak256(new Uint8Array(await res.arrayBuffer()));
      setVerify({ ok: h.toLowerCase() === d.fileHash.toLowerCase(), computed: h });
    } catch (e) { setVerify({ ok: false, err: errMsg(e) }); }
  };

  const lastDoc = docs[docs.length - 1];

  return (
    <div className="card">
      <h2>L/C #{String(id)} – {STATUS_VI[st]}</h2>
      <p>Importer: {lc.importer}<br />Exporter: {lc.exporter}<br />
        Issuing Bank: {lc.issuingBank}<br />Advising Bank: {lc.advisingBank}</p>
      <p>Số tiền: <b>{fmt(lc.amount)} tUSD</b> | Hạn: {fmtTime(lc.expiry)}</p>
      <p>Điều kiện: {lc.terms}</p>

      {/* Issuing Bank */}
      {st === 1 && (
        <div className="actions">
          <h3>Issuing Bank: Phê duyệt / từ chối</h3>
          <input placeholder="Địa chỉ Advising Bank (0x...)" value={advising} onChange={(e) => setAdvising(e.target.value)} />
          <input placeholder="Lý do (nếu từ chối)" value={note} onChange={(e) => setNote(e.target.value)} />
          <button disabled={busy} onClick={approve}>Phê duyệt</button>
          <button disabled={busy} onClick={reject}>Từ chối</button>
        </div>
      )}

      {/* Importer: ký quỹ 2 bước */}
      {st === 3 && isImporter && (
        <div className="actions">
          <h3>Importer: Ký quỹ (2 bước)</h3>
          <button disabled={busy} onClick={tokenApprove}>Bước 1: Approve token</button>
          <button disabled={busy} onClick={fund}>Bước 2: Ký quỹ (fundLC)</button>
        </div>
      )}

      {/* Exporter nộp chứng từ */}
      {st === 4 && isExporter && (
        <div className="actions">
          <h3>Exporter: Nộp chứng từ</h3>
          <input type="file" onChange={(e) => setFile(e.target.files[0])} />
          <button disabled={busy} onClick={submitDoc}>Upload + ghi hash lên chuỗi</button>
        </div>
      )}

      {/* Bank kiểm tra chứng từ */}
      {st === 5 && isReviewer && lastDoc && (
        <div className="actions">
          <h3>Ngân hàng: Kiểm tra chứng từ</h3>
          <button disabled={busy} onClick={verifyDoc}>Tải file và kiểm tra hash</button>
          {verify && !verify.loading && (
            <p className={verify.ok ? "ok" : "err"}>
              {verify.ok ? "✔ Hash khớp, file nguyên vẹn" : `✖ Hash KHÔNG khớp (${verify.err || verify.computed})`}
            </p>
          )}
          <input placeholder="Ghi chú" value={note} onChange={(e) => setNote(e.target.value)} />
          <button disabled={busy} onClick={() => review(true)}>Xác nhận hợp lệ</button>
          <button disabled={busy} onClick={() => review(false)}>Từ chối</button>
        </div>
      )}

      {/* Giải ngân */}
      {st === 6 && (isExporter || isIssuing) && (
        <div className="actions">
          <h3>Giải ngân</h3>
          <button disabled={busy} onClick={release}>Giải ngân cho Exporter</button>
        </div>
      )}

      {/* Hoàn tiền quá hạn */}
      {(st === 4 || st === 5) && (isImporter || isIssuing) && (
        <div className="actions">
          <button disabled={busy} onClick={refund}>Hoàn tiền (nếu L/C đã quá hạn)</button>
        </div>
      )}

      {/* Hủy hợp lệ */}
      {((st === 1 && isImporter) || (st === 3 && (isImporter || isIssuing)) || (st === 4 && isExporter)) && (
        <div className="actions"><button disabled={busy} onClick={cancel}>Hủy L/C</button></div>
      )}

      {msg && <p>{msg}</p>}

      <h3>Chứng từ</h3>
      {docs.length === 0 ? <p>Chưa có.</p> : (
        <ul>{docs.map((d, i) => (
          <li key={i}>
            #{i + 1} | hash: <code>{d.fileHash}</code> | <a href={ipfsToHttp(d.uri)} target="_blank" rel="noreferrer">file</a> |
            {" "}{["Chờ xét", "Chấp nhận", "Từ chối"][Number(d.status)]} {d.note && `– ${d.note}`}
          </li>
        ))}</ul>
      )}

      <h3>Lịch sử trạng thái</h3>
      <ol className="timeline">
        {history.map((h, i) => (
          <li key={i}>
            <b>{STATUS_VI[Number(h.status)]}</b> – {fmtTime(h.timestamp)} – {shortAddr(h.actor)}
            {h.note && <i> ({h.note})</i>}
          </li>
        ))}
      </ol>
    </div>
  );
}