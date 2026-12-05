const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const U = (n) => ethers.parseUnits(String(n), 6);
const DAY = 24 * 3600;
const DOC_HASH = ethers.keccak256(ethers.toUtf8Bytes("invoice-bl-packing-list"));
const S = { Requested: 1, Rejected: 2, Approved: 3, Funded: 4, DocsSubmitted: 5, DocsVerified: 6, Settled: 7, Cancelled: 8, Refunded: 9 };

async function deploy() {
  const [admin, importer, exporter, issuing, advising, stranger] = await ethers.getSigners();
  const token = await ethers.deployContract("TestUSD");
  const lc = await ethers.deployContract("LetterOfCredit", [await token.getAddress(), 3 * DAY]);
  await lc.grantRole(await lc.IMPORTER_ROLE(), importer.address);
  await lc.grantRole(await lc.EXPORTER_ROLE(), exporter.address);
  await lc.grantRole(await lc.ISSUING_BANK_ROLE(), issuing.address);
  await lc.grantRole(await lc.ADVISING_BANK_ROLE(), advising.address);
  await token.mint(importer.address, U(100000));
  return { admin, importer, exporter, issuing, advising, stranger, token, lc };
}

// ---- helper đưa L/C tới từng trạng thái ----
async function requested(ctx, amount = 1000) {
  const expiry = (await time.latest()) + 30 * DAY;
  await ctx.lc.connect(ctx.importer).requestLC(ctx.exporter.address, U(amount), expiry, "CIF; Incoterms 2020");
  return { ...ctx, id: 1n, expiry, amount: U(amount) };
}
async function approved(ctx) {
  const c = await requested(ctx);
  await c.lc.connect(c.issuing).approveLC(1, c.advising.address);
  return c;
}
async function funded(ctx) {
  const c = await approved(ctx);
  await c.token.connect(c.importer).approve(await c.lc.getAddress(), c.amount);
  await c.lc.connect(c.importer).fundLC(1);
  return c;
}
async function submitted(ctx) {
  const c = await funded(ctx);
  await c.lc.connect(c.exporter).submitDocuments(1, DOC_HASH, "ipfs://QmTest");
  return c;
}
async function verified(ctx) {
  const c = await submitted(ctx);
  await c.lc.connect(c.advising).reviewDocuments(1, true, "Documents comply");
  return c;
}
const fresh = () => loadFixture(deploy);

describe("TradeLC - LetterOfCredit", () => {
  describe("YC01/YC02 - Phân quyền và tạo L/C", () => {
    it("T01: người không có role Importer không tạo được L/C", async () => {
      const { lc, stranger, exporter } = await fresh();
      await expect(lc.connect(stranger).requestLC(exporter.address, U(1), 9999999999, "x"))
        .to.be.revertedWithCustomError(lc, "AccessControlUnauthorizedAccount");
    });
    it("T02: người thụ hưởng phải có role Exporter", async () => {
      const { lc, importer, stranger } = await fresh();
      await expect(lc.connect(importer).requestLC(stranger.address, U(1), 9999999999, "x"))
        .to.be.revertedWith("LC: beneficiary not exporter");
    });
    it("T03: Importer tạo L/C thành công, trạng thái Requested", async () => {
      const { lc, importer, exporter } = await fresh();
      const expiry = (await time.latest()) + 30 * DAY;
      await expect(lc.connect(importer).requestLC(exporter.address, U(1000), expiry, "CIF"))
        .to.emit(lc, "LCRequested").withArgs(1, importer.address, exporter.address, U(1000), expiry);
      expect((await lc.getLC(1)).status).to.equal(S.Requested);
    });
    it("T04: số tiền = 0 hoặc hạn trong quá khứ bị từ chối", async () => {
      const { lc, importer, exporter } = await fresh();
      await expect(lc.connect(importer).requestLC(exporter.address, 0, 9999999999, "x")).to.be.revertedWith("LC: amount is zero");
      await expect(lc.connect(importer).requestLC(exporter.address, U(1), 1, "x")).to.be.revertedWith("LC: expiry in the past");
    });
  });

  describe("YC03 - Phê duyệt / từ chối", () => {
    it("T05: Issuing Bank phê duyệt thành công", async () => {
      const c = await requested(await fresh());
      await expect(c.lc.connect(c.issuing).approveLC(1, c.advising.address)).to.emit(c.lc, "LCApproved");
      expect((await c.lc.getLC(1)).status).to.equal(S.Approved);
    });
    it("T06: người KHÔNG có quyền (Importer / người lạ) không phê duyệt được", async () => {
      const c = await requested(await fresh());
      await expect(c.lc.connect(c.importer).approveLC(1, c.advising.address)).to.be.revertedWithCustomError(c.lc, "AccessControlUnauthorizedAccount");
      await expect(c.lc.connect(c.stranger).approveLC(1, c.advising.address)).to.be.revertedWithCustomError(c.lc, "AccessControlUnauthorizedAccount");
    });
    it("T07: Issuing Bank từ chối, ghi lý do; Advising Bank không hợp lệ bị chặn", async () => {
      const c = await requested(await fresh());
      await expect(c.lc.connect(c.issuing).approveLC(1, c.stranger.address)).to.be.revertedWith("LC: invalid advising bank");
      await c.lc.connect(c.issuing).rejectLC(1, "Thiếu hạn mức tín dụng");
      expect((await c.lc.getLC(1)).status).to.equal(S.Rejected);
      const h = await c.lc.getHistory(1);
      expect(h[h.length - 1].note).to.equal("Thiếu hạn mức tín dụng");
    });
  });

  describe("YC04 - Ký quỹ", () => {
    it("T08: ký quỹ thành công, contract giữ đúng số token", async () => {
      const c = await approved(await fresh());
      await c.token.connect(c.importer).approve(await c.lc.getAddress(), c.amount);
      await expect(c.lc.connect(c.importer).fundLC(1))
        .to.changeTokenBalances(c.token, [c.importer, c.lc], [-c.amount, c.amount]);
      expect((await c.lc.getLC(1)).status).to.equal(S.Funded);
    });
    it("T09: không đủ allowance (chưa approve) -> revert", async () => {
      const c = await approved(await fresh());
      await expect(c.lc.connect(c.importer).fundLC(1)).to.be.revertedWithCustomError(c.token, "ERC20InsufficientAllowance");
    });
    it("T10: không đủ số dư token ký quỹ -> revert", async () => {
      const ctx = await fresh();
      await ctx.lc.grantRole(await ctx.lc.IMPORTER_ROLE(), ctx.stranger.address); // ví không có token
      const expiry = (await time.latest()) + 30 * DAY;
      await ctx.lc.connect(ctx.stranger).requestLC(ctx.exporter.address, U(500), expiry, "x");
      await ctx.lc.connect(ctx.issuing).approveLC(1, ctx.advising.address);
      await ctx.token.connect(ctx.stranger).approve(await ctx.lc.getAddress(), U(500));
      await expect(ctx.lc.connect(ctx.stranger).fundLC(1)).to.be.revertedWithCustomError(ctx.token, "ERC20InsufficientBalance");
    });
    it("T11: người khác Importer không ký quỹ được", async () => {
      const c = await approved(await fresh());
      await expect(c.lc.connect(c.stranger).fundLC(1)).to.be.revertedWith("LC: not importer");
    });
  });

  describe("YC07 - Giải ngân", () => {
    it("T12: luồng thành công: Exporter nhận đủ tiền, contract về 0", async () => {
      const c = await verified(await fresh());
      await expect(c.lc.connect(c.issuing).releasePayment(1))
        .to.changeTokenBalances(c.token, [c.exporter, c.lc], [c.amount, -c.amount]);
      expect((await c.lc.getLC(1)).status).to.equal(S.Settled);
    });
    it("T13: không giải ngân 2 lần", async () => {
      const c = await verified(await fresh());
      await c.lc.connect(c.exporter).releasePayment(1);
      await expect(c.lc.connect(c.exporter).releasePayment(1)).to.be.revertedWith("LC: wrong status");
      await expect(c.lc.connect(c.issuing).releasePayment(1)).to.be.revertedWith("LC: wrong status");
    });
    it("T21: chưa xác nhận chứng từ thì không giải ngân; người lạ không giải ngân", async () => {
      const c = await submitted(await fresh());
      await expect(c.lc.connect(c.exporter).releasePayment(1)).to.be.revertedWith("LC: wrong status");
      const v = await verified(await fresh());
      await expect(v.lc.connect(v.stranger).releasePayment(1)).to.be.revertedWith("LC: not authorized");
    });
  });

  describe("YC05/YC06 - Chứng từ", () => {
    it("T14: Exporter nộp chứng từ, hash lưu đúng; người khác không nộp được; hash rỗng bị chặn", async () => {
      const c = await funded(await fresh());
      await expect(c.lc.connect(c.stranger).submitDocuments(1, DOC_HASH, "u")).to.be.revertedWith("LC: not beneficiary");
      await expect(c.lc.connect(c.exporter).submitDocuments(1, ethers.ZeroHash, "u")).to.be.revertedWith("LC: empty hash");
      await expect(c.lc.connect(c.exporter).submitDocuments(1, DOC_HASH, "ipfs://QmTest"))
        .to.emit(c.lc, "DocumentSubmitted").withArgs(1, 0, DOC_HASH, "ipfs://QmTest");
      const docs = await c.lc.getDocuments(1);
      expect(docs[0].fileHash).to.equal(DOC_HASH);
    });
    it("T15: người lạ / Importer không được xác nhận chứng từ", async () => {
      const c = await submitted(await fresh());
      await expect(c.lc.connect(c.stranger).reviewDocuments(1, true, "x")).to.be.revertedWith("LC: not reviewer");
      await expect(c.lc.connect(c.importer).reviewDocuments(1, true, "x")).to.be.revertedWith("LC: not reviewer");
    });
    it("T16: chứng từ KHÔNG hợp lệ bị từ chối -> Exporter nộp lại -> được chấp nhận", async () => {
      const c = await submitted(await fresh());
      await c.lc.connect(c.advising).reviewDocuments(1, false, "Sai số B/L");
      expect((await c.lc.getLC(1)).status).to.equal(S.Funded);
      await expect(c.lc.connect(c.exporter).releasePayment(1)).to.be.revertedWith("LC: wrong status");
      const newHash = ethers.keccak256(ethers.toUtf8Bytes("corrected-docs"));
      await c.lc.connect(c.exporter).submitDocuments(1, newHash, "ipfs://QmFixed");
      await c.lc.connect(c.issuing).reviewDocuments(1, true, "OK");
      expect((await c.lc.getLC(1)).status).to.equal(S.DocsVerified);
      expect((await c.lc.getDocuments(1)).length).to.equal(2);
    });
    it("T17: nộp chứng từ sau hạn bị chặn", async () => {
      const c = await funded(await fresh());
      await time.increaseTo(c.expiry + 10);
      await expect(c.lc.connect(c.exporter).submitDocuments(1, DOC_HASH, "u")).to.be.revertedWith("LC: expired");
    });
  });

  describe("YC08 - Hết hạn, hoàn tiền, hủy, lịch sử", () => {
    it("T18: chưa hết hạn thì không hoàn tiền", async () => {
      const c = await funded(await fresh());
      await expect(c.lc.connect(c.importer).refundExpired(1)).to.be.revertedWith("LC: not refundable yet");
    });
    it("T19: L/C hết hạn, chưa nộp chứng từ -> Importer được hoàn đủ tiền; sau đó không giải ngân được", async () => {
      const c = await funded(await fresh());
      await time.increaseTo(c.expiry + 10);
      await expect(c.lc.connect(c.importer).refundExpired(1))
        .to.changeTokenBalances(c.token, [c.importer, c.lc], [c.amount, -c.amount]);
      expect((await c.lc.getLC(1)).status).to.equal(S.Refunded);
      await expect(c.lc.connect(c.importer).refundExpired(1)).to.be.revertedWith("LC: wrong status");
    });
    it("T20: đã nộp chứng từ nhưng ngân hàng chưa xét: chỉ hoàn sau grace period", async () => {
      const c = await submitted(await fresh());
      await time.increaseTo(c.expiry + 10);
      await expect(c.lc.connect(c.importer).refundExpired(1)).to.be.revertedWith("LC: not refundable yet");
      await time.increaseTo(c.expiry + 3 * DAY + 10);
      await c.lc.connect(c.importer).refundExpired(1);
      expect((await c.lc.getLC(1)).status).to.equal(S.Refunded);
    });
    it("T22: người lạ không hoàn tiền được", async () => {
      const c = await funded(await fresh());
      await time.increaseTo(c.expiry + 10);
      await expect(c.lc.connect(c.stranger).refundExpired(1)).to.be.revertedWith("LC: not authorized");
    });
    it("T23: hủy hợp lệ: Importer hủy khi Requested; Exporter đồng ý hủy khi Funded -> hoàn tiền", async () => {
      const r = await requested(await fresh());
      await r.lc.connect(r.importer).cancelLC(1);
      expect((await r.lc.getLC(1)).status).to.equal(S.Cancelled);

      const f = await funded(await fresh());
      await expect(f.lc.connect(f.importer).cancelLC(1)).to.be.revertedWith("LC: not authorized");
      await expect(f.lc.connect(f.exporter).cancelLC(1))
        .to.changeTokenBalances(f.token, [f.importer, f.lc], [f.amount, -f.amount]);
    });
    it("T24: lịch sử trạng thái đầy đủ theo thứ tự", async () => {
      const c = await verified(await fresh());
      await c.lc.connect(c.exporter).releasePayment(1);
      const h = (await c.lc.getHistory(1)).map((x) => Number(x.status));
      expect(h).to.deep.equal([S.Requested, S.Approved, S.Funded, S.DocsSubmitted, S.DocsVerified, S.Settled]);
    });
  });
});