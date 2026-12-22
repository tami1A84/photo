---
name: safari-viewport
description: 拡大を禁止せず、100dvh とセーフエリアで組み、入力欄の文字が16px以上。
severity: medium
references:
  - platform.safari
---

`index.html` のビューポートに `user-scalable=no` や `maximum-scale` がないか、CSS に `100vh` がないか、
上部と下部のバーがセーフエリアを足しているか、入力欄の文字が16px未満になっていないかを確かめる。
