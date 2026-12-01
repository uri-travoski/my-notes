---
id: 3d0c
title: markdown으로 여기서 할 수 있는 모든 것
---

아래에 있는 건 전부 이 노트 위쪽 도구 모음으로 만들었어요. 설정도, 플러그인도 없어요. 글자를 선택하면 도구 모음이 거기에 적용돼요. 빈 줄을 클릭하면 새로운 것이 시작돼요.

## 낱말

낱말을 **굵게** 하거나, *기울이거나*, ***둘 다*** 할 수 있어요. ~~이렇게~~ 줄을 그을 수도 있어요. <u>밑줄</u>도 그을 수 있어요. 작은 글씨는 <sub>아래 첨자</sub>로, 지수는 <sup>위 첨자</sup>로 가요.

글자는 <span style="color: #e03131">빨강</span>, <span style="color: #1971c2">파랑</span>, <span style="color: #2f9e44">초록</span>을 비롯해 아홉 가지 색이 돼요.

==노랑으로 강조==하거나 <mark style="background-color: rgba(64, 192, 87, 0.35)">초록으로</mark> 할 수 있어요.

스포일러는 누군가 클릭할 때까지 글자를 숨겨요. 선물은 ||레코드 플레이어||예요. 글자를 선택하고 **삽입** 메뉴에서 **스포일러**를 고르거나, 양쪽에 세로 막대를 두 개씩 입력하세요.

아이콘이나 로고를 :icon[gift] :icon[coffee] :icon[rocket-launch] :logo[github] 처럼 글 줄 안에 넣을 수 있어요. **삽입** > **아이콘 / 로고 / 이모지**에서 고르세요.

**Aa** 버튼이 크기와 글꼴을 바꿔요. 글자는 <span style="font-size: 0.85em">작게</span>, 보통으로, <span style="font-size: 1.6em">크게</span> 할 수 있어요. <span style="font-family: ui-sans-serif, system-ui, sans-serif">고딕</span>, <span style="font-family: ui-serif, Georgia, Cambria, serif">명조</span>, <span style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace">고정폭</span> 중에서 고를 수 있어요.

## 글자가 놓이는 자리

<p style="text-align: center;">이 문단은 가운데에 있어요.</p>

<p style="text-align: right;">이 문단은 오른쪽으로 밀려 있어요.</p>

정렬은 문단 전체를 옮겨요. 낱말 하나만 옮기지는 못해요. 문단에 커서를 두고 정렬 버튼을 쓰세요.

## 목록

- 평범한 항목
- 하나 더
  - Tab을 누르면 한 칸 들어가요
    - 한 번 더

1. 번호가 붙은 단계
2. 두 번째 단계
3. 중간에 단계를 넣어도 번호는 알아서 고쳐져요

- [x] 체크한 칸

- [ ] 체크 칸

  - [ ] Tab을 누르면 할 일이 한 칸 들어가요

  - [ ] 칸을 체크하고 움직임을 보세요

- [ ] Shift와 Tab을 누르면 들여쓰기가 줄어요

## 표

| 지역 | 노트 | 비중 |
| --- | :---: | ---: |
| 유럽 | 1,204 | 48% |
| 아메리카 | 902 | 36% |
| 아시아 | 401 | 16% |
<!-- table-fill: r0=blue r1c2=green r3c2=red -->

가운데 열은 가운데 정렬, 마지막 열은 오른쪽 정렬이에요. 열 가장자리를 끌면 넓어져요. 셀이나 행 전체에 표 막대에서 색을 입힐 수 있어요. 머리글 셀의 작은 화살표를 누르면 그 아래 행이 정렬되고, 한 번 더 누르면 반대로 정렬돼요.

표로 계산도 할 수 있어요. 셀에 `=`를 입력하면 함수를 고를 수 있어요. 셀에는 답이 보이고 노트에는 수식이 남으니, 답을 클릭하면 어떻게 계산했는지 볼 수 있어요.

| 품목 | 수량 | 가격 | 합계 |
| --- | ---: | ---: | ---: |
| 커피 | 2 | 3.50 | =B2*C2 |
| 케이크 | 1 | 4.20 | =B3*C3 |
|  |  | 합계 | =SUM(D2:D3) |

## 콜아웃

콜아웃은 읽는 사람이 놓치면 안 되는 것을 담는 색 상자예요. 빈 줄에 `[!`를 입력하면 하나를 고를 수 있어요.

> [!tip]+ 팁
> 아이콘을 클릭하면 접혀요.

> [!warning]+ 주의
> 종류마다 색과 아이콘이 달라요.

> [!danger]+ 위험
> 종류가 많아요. **삽입** 메뉴에 목록이 있어요.

> [!fold]- 접기
> 상자도 색도 없이, 열기 전까지 방해가 되지 않는 텍스트예요.

## 인용

> 인용은 여백에서 한 칸 들어오고 옆에 색 선이 붙어요.

## 각주

각주는 출처나 덧붙이는 말을 본문 밖에 두어요.[^1] 단어 뒤에 `[^1]`을 입력하거나 **삽입** 메뉴에서 **각주**를 고르세요. 작은 번호를 클릭하면 각주로 이동해요.

## 코드

코드는 띄어쓰기를 그대로 두고 언어에 따라 색이 붙어요. 블록 위쪽의 이름이 그 블록의 언어예요. 누르면 다른 언어를 고를 수 있어요.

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

긴 블록은 접힌 채로 열려서 노트의 나머지 부분이 가까이 있어요. 아래 버튼을 누르면 모든 줄이 보여요.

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

코드 블록에는 제목을 붙일 수 있어요. 언어 이름을 클릭하고 **제목 추가**를 고르세요. 제목 옆의 화살표를 누르면 블록이 한 줄로 접히고, 노트가 그 상태를 기억해요.

```bash title="backup.sh" fold
#!/bin/sh
# 노트 폴더를 날짜가 붙은 압축 파일로 복사해요.
tar -czf "notes-$(date +%F).tar.gz" "$HOME/Notes"
```

**복사 상자**에는 주소나 명령어처럼 복사할 것 하나만 담겨요. 버튼을 한 번 누르면 전부 복사돼요.

```copy
ssh-keygen -t ed25519 -C "laptop"
```

문장 안의 짧은 코드는 이렇게 보여요: `이것`. Cmd(Windows와 Linux에서는 Ctrl)를 누른 채 클릭하면 복사돼요.

## 수식

수식은 문장 안에 들어갈 수도 있고($a^2 + b^2 = c^2$처럼), 한 줄을 차지할 수도 있어요.

$$i\hbar\frac{\partial}{\partial t}\Psi = \hat{H}\Psi$$

## 이미지

![벚꽃 너머로 보이는 후지산.](/onboarding/fuji.webp){width=50 align=center}

이미지를 노트로 끌어다 놓거나 붙여 넣으세요. 한 번 클릭하면 크기를 바꾸거나 왼쪽, 가운데, 오른쪽으로 옮길 수 있어요. 위 이미지는 절반 너비로 가운데에 놓았어요.

## 지도

```map
35.3606, 138.7274
후지산
```

**삽입** > **위치**로 노트에 장소를 넣어 보세요. 지도는 저희 서버에서 오기 때문에 어디를 보는지 지도 회사가 알 수 없어요. 다른 Markdown 앱에서는 좌표와 이름으로 보여요.

## 링크

두 종류가 있고, 일부러 다르게 보이게 했어요.

- 웹 링크는 사이트를 열어요: [localhost:5173](http://localhost:5173/ko)
- 웹 링크에는 마우스를 올리면 보이는 글을 붙일 수 있어요. [이 링크](http://localhost:5173/ko/help "도움말 페이지")에 포인터를 올리고 잠시 기다려 보세요.
- 노트 링크는 당신의 다른 노트를 열어요: [[노트가 어떻게 보호되나요]]

둘 다 도구 모음에 버튼이 있어요. 사슬이 웹 링크를 만들어요. 대괄호는 노트 링크를 만들어요. 노트 목록을 보여 주고, 거기서 원하는 노트를 고르면 돼요. `[[`를 입력해도 똑같아요.

노트 링크가 꼭 노트 제목 그대로 보일 필요는 없어요. 제목, 세로줄(|), 그리고 페이지에 보일 글자를 차례로 입력하세요: [[노트가 어떻게 보호되나요|이 글자]]를 누르면 그 노트가 열려요.

노트 링크는 노트를 특정 제목 위치에서 열 수도 있어요. 노트 제목 뒤에 `#`을 입력하고 원하는 제목을 고르세요: [[노트가 어떻게 보호되나요#열쇠를 누가 가지나요]]는 그 노트를 열쇠 섹션에서 열어요. 개요에서 제목 옆의 링크 아이콘을 누르면 그런 링크가 복사돼요.

---

*이미 markdown을 쓰고 있다면 그대로 치세요. 치는 대로 서식이 붙어요. 어떤 노트든 원래 글자를 보려면 이 노트 오른쪽 아래의 **markdown 보기**를 누르세요.*

[^1]: 이것이 각주예요. 옆의 화살표를 누르면 위로 돌아가요.
