import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type Lang = "en" | "id";

const LANG_KEY = "kanvas.lang";

function readLang(): Lang {
  const saved = localStorage.getItem(LANG_KEY);
  return saved === "id" ? "id" : "en";
}

interface LangContextValue {
  lang: Lang;
  setLang: (lang: Lang) => void;
  tr: (en: string, id: string) => string;
}

const LangContext = createContext<LangContextValue>({
  lang: "en",
  setLang: () => undefined,
  tr: (en) => en,
});

export function LangProvider({ children }: { children: ReactNode }) {
  const [lang, setLang] = useState<Lang>(readLang);

  useEffect(() => {
    localStorage.setItem(LANG_KEY, lang);
    document.documentElement.lang = lang;
  }, [lang]);

  const tr = (en: string, id: string) => (lang === "en" ? en : id);

  return <LangContext.Provider value={{ lang, setLang, tr }}>{children}</LangContext.Provider>;
}

export function useLang() {
  return useContext(LangContext);
}
