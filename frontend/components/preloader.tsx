'use client';

import { AnimatePresence, motion } from 'framer-motion';
import { Lottie } from 'lottie-react';
import Image from 'next/image';
import { useEffect, useState } from 'react';
import loaderData from './trendz-loader.json';

export function LottieLoader({ label = 'Loading data…', size = 84 }: { label?: string; size?: number }) {
  return (
    <div role="status" className="flex flex-col items-center justify-center gap-2 py-12">
      <div style={{ width: size, height: size }}>
        <Lottie src={loaderData} className="h-full w-full" loop autoplay />
      </div>
      <p className="text-xs font-semibold uppercase tracking-[0.12em] text-[#5c626d]">{label}</p>
    </div>
  );
}

/** Full-screen branded Lottie preloader shown briefly on initial page load. */
export function Preloader() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(false), 950);
    return () => clearTimeout(timer);
  }, []);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="preloader"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-[#0f1115]"
          aria-label="Loading TrendzOne ERP"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.94 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.35 }}
            className="flex flex-col items-center gap-5"
          >
            <Image src="/logo-light.png" alt="Trendz Comfortz" width={1557} height={768} className="h-auto w-44" priority />
            <div className="h-24 w-24">
              <Lottie src={loaderData} className="h-full w-full" loop autoplay />
            </div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-[#e6cfb8]">
              TrendzOne ERP
            </p>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
