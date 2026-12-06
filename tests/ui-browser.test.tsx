// @vitest-environment happy-dom
import React from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../src/client/App.js';
import { setStoredSessionToken } from '../src/client/lib/api.js';
import { startTestServer, type RunningTestServer } from './helpers/testServer.js';
import { seedPilotData } from '../src/server/db/seed.js';

describe('Arayüz (React DOM) ve Canlı Backend Etkileşim Testleri', () => {
  let ctx: RunningTestServer;

  beforeEach(async () => {
    ctx = await startTestServer();
    seedPilotData(ctx.db, `${ctx.tempDir}/uploads`);
    setStoredSessionToken(null);

    const happyWin = window as unknown as {
      happyDOM?: { setURL: (url: string) => void; waitUntilComplete?: () => Promise<void> };
    };
    happyWin.happyDOM?.setURL(`${ctx.baseUrl}/`);
  });

  afterEach(async () => {
    cleanup();
    const happyWin = window as unknown as {
      happyDOM?: { waitUntilComplete?: () => Promise<void> };
    };
    await happyWin.happyDOM?.waitUntilComplete?.();
    setStoredSessionToken(null);
    await ctx.cleanup();
  });

  it('Yolcu arayüzünde giriş yapar, teklifleri karşılaştırır, sürücü seçer ve 4 haneli biniş PIN kodunu görür', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Platforma Giriş Yapın/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Yolcu \(Elif Yılmaz\)/i }));

    await waitFor(() => {
      expect(screen.getByText(/Başvuran Sürücüleri Karşılaştır & Seç/i)).toBeInTheDocument();
      expect(screen.getByText(/Zeynep A\./i)).toBeInTheDocument();
      expect(screen.getByText(/Ahmet D\./i)).toBeInTheDocument();
    });

    const selectButtons = screen.getAllByRole('button', {
      name: /Bu Sürücüyü Seç & Eşleşmeyi Kesinleştir/i,
    });
    expect(selectButtons.length).toBe(2);
    await user.click(selectButtons[0]);

    await waitFor(
      () => {
        expect(screen.getByText(/Biniş Doğrulama PIN Kodu/i)).toBeInTheDocument();
        expect(screen.getAllByText(/Zeynep Arslan/i).length).toBeGreaterThan(0);
        expect(screen.getByText(/34 ULA 205/i)).toBeInTheDocument();
      },
      { timeout: 4000 }
    );
  });

  it('Sürücü arayüzünde giriş yapar, uyumluluk rozetini ve canlı iş havuzunu görür', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Platforma Giriş Yapın/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Onaylı Sürücü \(Ahmet Demir\)/i }));

    await waitFor(() => {
      expect(screen.getByText(/UlaşımAğı Sürücü Merkezi/i)).toBeInTheDocument();
      expect(screen.getByText(/BELGELİ & ONAYLI/i)).toBeInTheDocument();
      expect(screen.getByText(/ÇEVRİMİÇİ \(ONLINE\)/i)).toBeInTheDocument();
      expect(screen.getByText(/Başvurunuz İletildi:/i)).toBeInTheDocument();
    });
  });

  it('Yönetim panelinde giriş yapar, KPI göstergelerini görür ve bekleyen sürücü belgesini onaylar', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Platforma Giriş Yapın/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Operasyon Merkezi \(Admin\)/i }));

    const docTabBtn = await waitFor(() => {
      const btn = screen.getByRole('button', { name: /Belge Onayları \(5\)/i });
      expect(btn).toBeInTheDocument();
      return btn;
    });

    await user.click(docTabBtn);

    await waitFor(() => {
      expect(screen.getAllByText(/Can Öztürk/i).length).toBeGreaterThan(0);
    });

    const approveButtons = screen.getAllByRole('button', { name: /^Onayla$/i });
    expect(approveButtons.length).toBe(5);
    await user.click(approveButtons[0]);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Belge Onayları \(4\)/i })).toBeInTheDocument();
    });
  });

  it('Faz 2: Eşleşme sonrasında rota haritasını, güvenli mesajlaşmayı ve dijital mutabakat özetini çalıştırır', async () => {
    const user = userEvent.setup();
    render(<App />);

    await waitFor(() => {
      expect(screen.getByText(/Platforma Giriş Yapın/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Yolcu \(Elif Yılmaz\)/i }));

    await waitFor(() => {
      expect(screen.getByText(/Zeynep A\./i)).toBeInTheDocument();
    });

    const selectButtons = screen.getAllByRole('button', {
      name: /Bu Sürücüyü Seç & Eşleşmeyi Kesinleştir/i,
    });
    await user.click(selectButtons[0]);

    await waitFor(() => {
      expect(screen.getByText(/Güvenli Eşleşme İçi Mesajlaşma/i)).toBeInTheDocument();
      expect(screen.getByText(/İstanbul Bölge & Rota Görünümü/i)).toBeInTheDocument();
    });

    const chatInput = screen.getByPlaceholderText(/Buluşma veya konum notu yazın/i);
    await user.type(chatInput, 'Bina ana girişindeyim');
    await user.click(screen.getByRole('button', { name: /^Gönder$/i }));

    await waitFor(() => {
      expect(screen.getByText(/Bina ana girişindeyim/i)).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /Dijital Mutabakat Özeti/i }));

    await waitFor(() => {
      expect(screen.getByText(/Dijital Aracılık & Emanet Mutabakat Özeti/i)).toBeInTheDocument();
      expect(screen.getByText(/Belge No: UA-/i)).toBeInTheDocument();
    });
  });
});
