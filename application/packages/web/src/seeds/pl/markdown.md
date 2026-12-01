---
id: 3d0c
title: Wszystko, co markdown tu potrafi
---

Wszystko poniżej powstało za pomocą paska u góry tej notatki. Żadnych ustawień, żadnych wtyczek. Zaznacz tekst, a pasek na niego działa. Kliknij w pustą linijkę, a zacznie coś nowego.

## Słowa

Słowo możesz **pogrubić**, dać *kursywą* albo ***jedno i drugie***. Możesz je przekreślić, ~~tak jak to~~. Możesz je <u>podkreślić</u>. Drobny druk idzie w <sub>indeks dolny</sub>, a potęgi w <sup>górny</sup>.

Tekst może być <span style="color: #e03131">czerwony</span>, <span style="color: #1971c2">niebieski</span>, <span style="color: #2f9e44">zielony</span> albo w jednym z dziewięciu kolorów.

Może być ==podświetlony na żółto== albo <mark style="background-color: rgba(64, 192, 87, 0.35)">na zielono</mark>.

Spoiler ukrywa słowa, dopóki ktoś ich nie kliknie: prezent to ||gramofon||. Zaznacz słowa i wybierz **Spoiler** w menu **Wstaw** albo wpisz dwie kreski z każdej strony.

Ikona albo logo może stać w linijce tekstu, jak :icon[gift] :icon[coffee] :icon[rocket-launch] albo :logo[github]. Wybierz je w **Wstaw** > **Ikony / loga / emoji**.

Przycisk **Aa** zmienia rozmiar i krój. Tekst może być <span style="font-size: 0.85em">mały</span>, zwykły albo <span style="font-size: 1.6em">duży</span>. Może być <span style="font-family: ui-sans-serif, system-ui, sans-serif">bezszeryfowy</span>, <span style="font-family: ui-serif, Georgia, Cambria, serif">szeryfowy</span> albo <span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace">o stałej szerokości</span>.

## Gdzie stoją słowa

<p style="text-align: center;">Ten akapit jest wyśrodkowany.</p>

<p style="text-align: right;">Ten jest przesunięty w prawo.</p>

Wyrównanie przesuwa cały akapit, nigdy pojedyncze słowo. Postaw kursor w akapicie i użyj przycisku wyrównania.

## Listy

- Zwykły punkt
- Kolejny
  - Naciśnij Tab, żeby wciąć linijkę
    - I jeszcze raz

1. Ponumerowany krok
2. Drugi krok
3. Wstaw krok gdziekolwiek, a numery poprawią się same

- [x] Pole, które zaznaczyłeś

- [ ] Pole

  - [ ] Naciśnij Tab, żeby wciąć zadanie

  - [ ] Zaznacz pole i zobacz animację

- [ ] Naciśnij Shift i Tab, żeby zmniejszyć wcięcie

## Tabele

| Region | Notatki | Udział |
| --- | :---: | ---: |
| Europa | 1204 | 48 % |
| Ameryki | 902 | 36 % |
| Azja | 401 | 16 % |
<!-- table-fill: r0=blue r1c2=green r3c2=red -->

Środkowa kolumna jest wyśrodkowana, a ostatnia wyrównana do prawej. Przeciągnij krawędź kolumny, żeby ją poszerzyć. Komórka albo cały wiersz może dostać kolor z paska tabeli. Mała strzałka w komórce nagłówka sortuje wiersze pod nią, a drugie kliknięcie sortuje je w odwrotnej kolejności.

Tabela umie też liczyć. Wpisz `=` w komórce, żeby wybrać funkcję. Komórka pokazuje wynik, a notatka zachowuje formułę, więc kliknij wynik, żeby zobaczyć, jak powstał.

| Pozycja | Ilość | Cena | Razem |
| --- | ---: | ---: | ---: |
| Kawa | 2 | 3.50 | =B2*C2 |
| Ciasto | 1 | 4.20 | =B3*C3 |
|  |  | Suma | =SUM(D2:D3) |

## Ramki

Ramka to kolorowe pudełko na coś, czego czytelnik nie może przegapić. Wpisz `[!` w pustej linijce, żeby ją wybrać.

> [!tip]+ Wskazówka
> Kliknij jej ikonę, żeby ją zwinąć.

> [!warning]+ Uwaga
> Każdy rodzaj ma swój kolor i swoją ikonę.

> [!danger]+ Niebezpieczeństwo
> Jest ich wiele. Menu **Wstaw** je wymienia.

> [!fold]- Zwijane
> Bez ramki i bez koloru: tylko tekst, który nie przeszkadza, dopóki go nie otworzysz.

## Cytaty

> Cytat odsuwa się od marginesu i dostaje kolorową kreskę z boku.

## Przypisy

Przypis trzyma źródło albo dygresję z dala od tekstu.[^1] Wpisz `[^1]` po słowie albo wybierz **Przypis** w menu **Wstaw**. Kliknij małą liczbę, aby przejść do przypisu.

## Kod

Kod zachowuje odstępy i dostaje kolory zależnie od języka. Nazwa na górze bloku to jego język: kliknij ją, żeby wybrać inny.

```js
export function seal(note, key) {
  const nonce = randomBytes(24);
  return xchacha20poly1305(key, nonce).encrypt(note);
}
```

```python
def rolling_mean(values, window):
    return [sum(values[i:i + window]) / window
            for i in range(len(values) - window + 1)]
```

Długi blok otwiera się zwinięty, żeby reszta notatki była blisko. Przycisk pod nim pokazuje wszystkie wiersze.

```js
const WORDS_PER_MINUTE = 200;

export function readingStats(markdown) {
  const text = markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[#*_~`>|-]/g, ' ');

  const words = text.split(/\s+/).filter(Boolean);
  const headings = markdown.match(/^#{1,6} /gm) ?? [];
  const tasks = markdown.match(/^\s*- \[[ x]\] /gm) ?? [];
  const done = tasks.filter((task) => task.includes('[x]'));

  return {
    words: words.length,
    minutes: Math.max(1, Math.round(words.length / WORDS_PER_MINUTE)),
    headings: headings.length,
    tasks: tasks.length,
    done: done.length,
  };
}

export function summary(stats) {
  const parts = [`${stats.words} words`, `${stats.minutes} min read`];
  if (stats.headings > 0) {
    parts.push(`${stats.headings} sections`);
  }
  if (stats.tasks > 0) {
    parts.push(`${stats.done} of ${stats.tasks} tasks done`);
  }
  return parts.join(' · ');
}

export function isLongRead(stats) {
  return stats.minutes >= 10;
}
```

Blok kodu może mieć tytuł. Kliknij nazwę języka i wybierz **Dodaj tytuł**. Strzałka obok tytułu zwija blok do jednej linijki, a notatka to zapamiętuje.

```bash title="backup.sh" fold
#!/bin/sh
# Skopiuj folder z notatkami do archiwum z datą.
tar -czf "notes-$(date +%F).tar.gz" "$HOME/Notes"
```

**Pole do kopiowania** trzyma jedną rzecz do skopiowania, na przykład adres albo polecenie. Jego przycisk kopiuje całość jednym kliknięciem.

```copy
ssh-keygen -t ed25519 -C "laptop"
```

Krótki kawałek kodu w środku zdania wygląda tak: `to`. Przytrzymaj Cmd (Ctrl w Windows i Linuksie) i kliknij go, żeby go skopiować.

## Matematyka

Matematyka może siedzieć w zdaniu, jak $a^2 + b^2 = c^2$, albo stać w osobnej linijce:

$$i\hbar\frac{\partial}{\partial t}\Psi = \hat{H}\Psi$$

## Obrazy

![Góra Fudżi za kwiatami wiśni.](/onboarding/fuji.webp){width=50 align=center}

Przeciągnij obraz do notatki albo go wklej. Kliknij raz, żeby zmienić rozmiar, albo przesunąć go w lewo, na środek lub w prawo. Ten wyżej ma połowę szerokości i jest wyśrodkowany.

## Mapy

```map
35.3606, 138.7274
Fudżi
```

Umieść miejsce w notatce przez **Wstaw** > **Lokalizacja**. Mapa pochodzi z naszego własnego serwera, więc żadna firma mapowa nie widzi, gdzie patrzysz. W każdej innej aplikacji Markdown widać ją jako współrzędne i nazwę.

## Linki

Są dwa rodzaje i celowo wyglądają inaczej.

- Link internetowy otwiera stronę: [localhost:5173](http://localhost:5173/pl)
- Link internetowy może mieć tekst po najechaniu. Najedź na [ten link](http://localhost:5173/pl/help "Nasze strony pomocy") i poczekaj.
- Link do notatki otwiera inną twoją notatkę: [[Jak chronione są twoje notatki]]

Oba mają przycisk na pasku. Łańcuch robi link internetowy. Nawiasy kwadratowe robią link do notatki: wypisują twoje notatki, a ty wybierasz tę, o którą ci chodzi. Wpisanie `[[` działa tak samo.

Link do notatki może też otworzyć notatkę przy jednym z jej nagłówków. Wpisz `#` po tytule i wybierz nagłówek: [[Jak chronione są twoje notatki#Kto ma twój klucz]] otwiera tę notatkę przy sekcji o kluczu. Ikona linku przy nagłówku w konspekcie skopiuje taki link za ciebie.

---

*Jeśli już piszesz w markdownie, po prostu pisz, a formatuje się w locie. Surowy tekst za dowolną notatką zobaczysz przez **Pokaż markdown** na dole po prawej w tej notatce.*

[^1]: To jest przypis. Strzałka obok zabiera cię z powrotem na górę.
