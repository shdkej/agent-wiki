# Agent Wiki

## 목적

Agent Wiki는 Knowledge Lab에서 검토·컴파일한 문서를 공개적으로 읽는 정적 문서 사이트입니다. 원문과 운영 기록은 Knowledge Lab에 남기고, 이 저장소는 읽기 화면과 컴파일된 문서만 제공합니다.

## 핵심 기능

- 홈과 사이드바의 동일한 주제별 목차, 문서체계 2.0 원본 주제 지도, 전문 검색
- 컴파일된 문서의 정적 공개
- 상단 **최근 변경** 메뉴: Git 이력의 최근 20개 커밋을 기준으로 최대 30개 문서를 파일 단위로 보여 주고, 최근 삭제된 문서는 최대 5개를 추가로 표시합니다. 파일마다 가장 최근 변경만 남기며, 삭제된 문서는 링크 없이 취소선으로 표시합니다.

## 개발

```bash
npm ci
npm run dev
```

검증 명령:

```bash
npm run test:source-nav
npm run verify:source-nav
npm run verify:reader-nav
npm run types:check
npm run build
```

## 문서와 목차 편집

- 독자용 목차는 `content/reader-navigation.json`에서 편집합니다. 읽을 노트에는 대표 주제 한 곳을 지정하고, 각 주제의 첫 세 편을 홈에 먼저 표시합니다. 홈을 갱신할 때는 `npm run generate:reader-nav`를 실행합니다.
- 원본 주제 지도와 기존 문서 URL은 독자용 목차와 독립적으로 관리합니다. `content/docs/mandalart-core-inventory.json` v2는 2.0의 현재 원본과 기존 페이지를 명시적으로 연결합니다. 원본 이동·병합에도 URL을 유지하고, 빈 `targets`는 미컴파일 원본, `legacy`는 원본이 삭제된 기존 페이지입니다. 지도는 `npm run generate:source-nav`로 갱신하며 새 본문을 만들지 않습니다. 이전 `*:mandalart-nav` 명령도 호환됩니다.
- 원본이 있는 KL에서는 현재 원본 목록과 매핑을 대조하고, raw checkout이 없는 CI에서도 모든 compiled target·legacy·지도·링크를 검사합니다. 명시한 `MANDALART_SOURCE_ROOT`가 없으면 실패합니다. 삭제된 원문을 인용하는 본문은 실제 검토했던 KL 커밋의 출처를 유지합니다. 지도 연결만으로 최신 원문을 컴파일했다고 간주하지 않습니다.
- 새로 수집된 원본은 KL 동기화 영수증의 `pending_wiki_mapping`과 ingest 원장의 blob이 실제 파일과 일치하면 매핑 검토를 기다릴 수 있습니다. `queued`, `published`, `integrated`, `rejected` 상태에서 이 대기가 가능하며, 기존 지도에 원본을 등록하면 일반 검증을 적용합니다. `selected` 원본은 매핑을 완료해야 합니다. 공개 목차에는 등록된 원본만 표시하고 검증 출력에는 대기 건수도 표시합니다.
- 각 대응 노트의 `원본 분류`와 카테고리 태그는 위 v2 매핑을 따릅니다. `Meta/` 등 기존 URL을 현재 원본의 카테고리로 해석하지 않습니다. 원본이 삭제된 보관 노트는 `이전 원본 보관`과 `legacy`로 표시합니다. `verify:source-nav`는 이 표기·태그의 일치와 본문의 구형 8×8·원본 1:1·현재 Meta 분류 문구도 검사합니다. 명시적인 과거 설명, 일반적인 1:1 대화와 숫자·포트 표기는 구분합니다. 홈의 4개 독자용 주제는 원본 분류와 별도입니다.
- 노트 내부 목차는 본문 헤딩에서 생성합니다. `##`에는 독자가 찾는 큰 주제를, `###`에는 해당 주제의 세부 항목을 둡니다. 더 깊은 헤딩은 본문에서 읽을 수 있습니다. 기존 제목을 바꿀 때는 헤딩 끝의 `[#기존-id]`로 기존 링크를 보존합니다.
- 대응 노트를 편집하기 전에 KL의 원문과 현재 위키 문서를 읽습니다. **새 위키 문서를 만들지 않으며**, 여러 자료의 비교·종합도 `content/docs/outputs/`의 기존 페이지 안에서 주제 경계를 유지하며 보강합니다. 맞는 기존 페이지가 없으면 KL에 사유를 남깁니다. 편집 범위는 [KL 운영 규칙](https://github.com/shdkej/knowledge-lab/blob/main/schema/agent-rules.md), 수집·상태·컴파일 조건은 [ingest 정책](https://github.com/shdkej/knowledge-lab/blob/main/ingest/POLICY.md)이 정본입니다. 원본·검토·운영 이력은 KL의 `source/`, `ingest/`, `logs/`에서 확인합니다.

## 데이터와 의존성

- 문서 입력: `content/docs/`
- 최근 변경 목록과 문서별 변경된 줄: 빌드 시점의 이 저장소 Git 이력. 문서마다 200줄까지 표시하고, 링크 주소는 주소 자체가 바뀐 경우에만 표시
- UI/문서 엔진: Next.js, Fumadocs

## 배포

`main` 브랜치 push가 GitHub Actions의 `.github/workflows/deploy.yml`을 실행해 GitHub Pages로 정적 결과물(`out/`)을 배포합니다. 최근 변경 목록은 배포 워크플로가 전체 Git 이력을 내려받아야 정확합니다.

## 한계

최근 변경 목록은 정적 빌드 시점의 Git 이력 스냅샷이며, 실시간으로 갱신되지 않습니다.
