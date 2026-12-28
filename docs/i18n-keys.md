# i18n keys — complete reference (TigerTag Studio)

> Extracted from `CLAUDE.md` to keep the always-loaded instructions lean. **Read this on demand instead of re-reading the locale JSON files.** All **12 locales** (en/fr/de/es/it/zh/pt/pt-pt/pl/ru/nl/tr) have every key below. To add/change keys use `npm run i18n:add` (never hand-edit the locale files) — see `.agents/rules/i18n-keys.md`.

### App / status
| Key | Purpose |
|-----|---------|
| `backendIdle` | Health tooltip idle |
| `backendOk` | Health tooltip ok (also used with `— N ms` suffix) |
| `backendErr` | Health tooltip error `{{n}}` |
| `backendOffline` | Health tooltip offline |
| `rfidNoReader` | RFID no reader |

### Community / links
| Key | Purpose |
|-----|---------|
| `githubBtn` | GitHub button |
| `discordBtn` | Discord button |
| `mobileApp` | QR label |

### Settings panel
| Key | Purpose |
|-----|---------|
| `settingsOpenBtn` | Settings button label |
| `settingsTitle` | Panel title |
| `settingsLang` | Language section label |
| `settingsExport` | Settings → Data: export the whole inventory as .ttag |
| `settingsExportXlsx` / `xlsxExportOk` | Settings → Data: export the whole inventory as an .xlsx spreadsheet + its confirmation |
| `settingsCopied` | Copy confirmation |
| `debugOpenBtn` | Open debug panel button |
| `fsExplorerOpenBtn` | Open Firestore explorer button (opens debug panel on the Firestore tab) |
| `sectionTags` | Detail-panel Tags/Balises section label |
| `tagAdd` | Tag input placeholder ("Add a tag…") |
| `tagRemove` | Remove-tag button tooltip |
| `sortBy` | Grid-view sort dropdown title |
| `sortDir` | Grid-view sort direction toggle title |
| `fbAdd` / `fbRemove` | Filter bar (renderer/filter-bar.js): the search field's filter icon (accessible name) / a chip's ✕ |
| `fbChipIs` / `fbChipIsNot` (`{{field}}`, `{{values}}`) | A chip's text: "Brand is Bambu Lab, Sunlu +1" / "… is not …" |
| `fbIs` / `fbIsNot` | The is / is not switch in a chip's editor |
| `fbMin` / `fbMax` | A range chip's editor (Weight): at least / at most |
| `fbSearchFor` (`{{q}}`) / `fbFilterBy` (`{{field}}`) | The field list under the search field while text is typed: keep it as a search / add the filter it names |
| `fbNothing` | A filter menu with nothing to list |
| `fbList` / `fbNotStored` | Field "List" (to order / favourite) / the Rack field's value for a spool in no rack |
| `toolRepairPlus` / `toolRepairPlusTip` | Toolbox "Restore TigerTag+" action + tooltip (keys kept as `Repair*`; label reads "Restore") |
| `toolRepairNoChip` / `toolRepairNoBackup` | Restore guard messages (chip not on reader / no backup) |
| `toolRepairWriting` / `toolRepairDone` / `toolRepairAlready` / `toolRepairFailed` | Restore progress/result states |
| `chipRestoreNeedChip` | New-chip card, greyed "Restore TigerTag+" choice and the Restore card's empty state: put a worn or wiped TigerTag+ that has a backup on the TigerPOD |
| `chipRestoreCertified` | Restore card: badge on a backup whose factory signature checks out |
| `labelTitle` / `labelToolbox` / `labelToolboxTip` / `labelProductCta` / `roTabLabel` | Label card title; the spool toolbox row that opens it and its ⓘ; the "Print its label" button (catalogue card, QR buttons); the product sheet's "QR label" tab |
| `labelKindSpool` / `labelKindProduct` / `labelNoQr` | Label card: spool or product label; a legacy id printed without a QR |
| `labelTemplate` / `labelTpl_classic` / `labelTpl_expanded` / `labelTpl_compact` / `labelTpl_slim` / `labelTpl_slicer` / `labelTpl_vertical` / `labelTpl_verticalBold` / `labelTpl_verticalCompact` / `labelTpl_qrOnly` | Label card: the nine templates |
| `labelSlotsHint` / `labelSlotAdd` / `labelSlotNone` / `labelSlotTd` / `labelNote` / `labelNoteAdd` | Label card: the values lines and the note line, chosen on the preview itself (the hint under it, the empty line's aria-label, the menu's Empty, the note entry and its key's aria-label; nozzle, bed, drying reuse `lbNozzle`, `lbBed`, `addProductDrying`; diameter `detDiameter`) |
| `labelPrint` / `labelExportFailed` | Label card: Print button, export error |
| `labelBle` / `labelBleSearch` / `labelBleChoose` / `labelBleConnect` / `labelBlePrinting` / `labelBleDone` / `labelBleNone` | Label card: the Bluetooth label printer button and its steps (searching, which printer when several are in range, connecting, printing, printed on `{{name}}`, no printer found) |
| `labelBleChange` / `labelBlePickTitle` / `labelBleDefault` / `labelBleCompat` | Label card: the main key reads `labelPrint` (or `labelBatchPrint`) over the default printer's model on a second line; the aria-label of the key beside it that changes the printer, the window listing the label printers (title "Label printers", the "Default" pill) and the link to the wiki's compatible printers page |
| `bulkLabels` / `labelBatchCount` / `labelBatchPrint` / `labelBatchStop` / `labelBatchProgress` / `labelBatchResume` / `labelBatchStopped` / `labelBatchDone` / `labelBatchFailed` | Labels in a batch: the bulk bar's key, the card's count, "Print N labels" (the printer's model under it), Stop, "Label `{{done}}` / `{{total}}`…", resume from label `{{n}}`, stopped / printed / dropped messages |
| `linkValuesUpdate` / `linkValuesUpdateNote` / `linkValuesInfo` / `linkValuesHoldTip` / `spoolLinkNotMine` | Spool links (QR, `?spool=`, `tigertag://spool/`): the held banner proposing a link's weight / note, its ⓘ and hold tip; a link to a spool not in the inventory(no answer from qr.tigertag.io) |
| `spoolLinkForeign` / `spoolLinkPrivate` / `qrLinkNoProduct` / `qrLinkNewer` | A pasted or scanned qr.tigertag.io link: the product card's line for someone else's spool, that spool having no product to show (404), a product link to no product (or one unknown), a label from a newer version |
| `toolFormatRfid` / `toolFormatRfid2` / `toolFormatRfidTip` | Toolbox "Erase the {{tier}}" action — 1 chip / 2 chips label (`{{tier}}` = TigerTag / TigerTag+) + ⓘ info bubble (writes the official TigerTag Init payload → reusable TigerTag) |
| `toolEraseRfid` / `toolEraseRfid2` / `toolEraseRfidTip` | Toolbox "Recycle to NFC" action — 1 chip / 2 chips label + ⓘ info bubble (writes the SDK blank-NDEF payload → generic NFC tag) |
| `encErase` / `encRecycle` | Chip modal hold button when erasing a TigerTag or recycling it to NFC (the title reuses `toolFormatRfid` / `toolEraseRfid`) |
| `toolMeasureColorTip` / `toolMeasureTdTip` / `toolEditImgTip` / `twinLinkActionTip` / `toolRemoveFromRackTip` / `encodeCloudTip` / `burnRfidTip` / `toolRefreshApiTip` / `toolDuplicateTip` / `twinLinkUnlinkHint` | ⓘ info-bubble text for the remaining toolbox actions (one per button) |
| `toolDuplicateNeedContainer` | Red help bubble over the container picker's search when "Duplicate" is pressed on a spool with no container |
| `backupBadge` | "Signature backed up" tooltip on the shield-check badge |

### Account management
| Key | Purpose |
|-----|---------|
| `addAccountLabel` | Add account button / modal title |
| `addAccountAuthError` | Friendly error for invalid email/API key |
| `btnSignIn` | Sign in button |
| `btnDisconnect` | Disconnect button |
| `btnRefresh` | Refresh button |
| `btnSwitchAccount` | Switch account button |
| `noAccounts` | Empty accounts message |
| `accountActive` | "Active" badge |
| `cancelLabel` | Cancel button in modals |
| `displayNameLabel` | Display name field label in edit-account modal |
| `eacThemeStyle` | Profile window: aria label of the colour style row |
| `themeStyle_solid` / `_bicolor` / `_tricolor` / `_rainbow` / `_aurora` | Colour style mode names (tricolor no longer offered, kept for stored styles) |
| `themeStyleLocked` | Red bubble on a locked style or on the intensity slider: the TigerSquad level that unlocks it (`{{tier}}`) |
| `themeStyleSlot` | aria label of a colour slot (`{{n}}`) |
| `themeIntensity` | Intensity slider label (TigerSquad members) |
| `themeSmooth` | Smoothness slider label (blend between a Bicolor / Rainbow's colours) |

### Login modal
| Key | Purpose |
|-----|---------|
| `loginSignInTitle` | Modal title (sign-in mode) |
| `loginSignInSubtitle` | Modal subtitle (sign-in mode) |
| `loginCreateTitle` | Modal title (create account mode) |
| `loginCreateSubtitle` | Modal subtitle (create account mode) |
| `loginGoogle` | Google sign-in button |
| `loginOr` | Separator label |
| `loginEmailPlaceholder` | Email input placeholder |
| `loginPasswordPlaceholder` | Password input placeholder |
| `loginConfirmPasswordPlaceholder` | Confirm password placeholder |
| `loginForgotPassword` | Forgot password link |
| `loginRememberMe` | Stay signed in checkbox |
| `loginNoAccount` | "Don't have an account?" |
| `loginCreateAccount` | "Create account" toggle button |
| `loginHaveAccount` | "Already have an account?" |
| `loginResetSent` | Password reset email sent confirmation |
| `loginPasswordMismatch` | Passwords don't match error |
| `loginPasswordTooShort` | Password too short error |
| `loginEmailInUse` | Email already registered error |

### Credentials card
| Key | Purpose |
|-----|---------|

### Inventory / filters
| Key | Purpose |
|-----|---------|
| `btnViewTable` | Table view button |
| `btnViewGrid` | Grid view button |
| `btnExport` | Export JSON button |
| `searchPlaceholder` | Search input placeholder |
| `searchPlaceholderPrinter` | Search input placeholder in the printer view |
| `printerEndsAt` | Printer table column — wall-clock finish time of the current job |
| `printerPreview` | Printer table column — print-preview thumbnail header |
| `noInventory` | Empty state: no inventory |
| `noMatch` | Empty state: no match |
| `invLoading` | Loading spinner label |
| `qrScanScanning` / `qrScanFound` | Camera QR card: status pill while scanning / on a read |
| `linkedChipAddQr` / `linkedChipQrTip` | Add chooser: the "Add from QR code" tile and its ⓘ tip |
| `linkedChipAddTag` / `linkedChipTagTip` | Add chooser: the "Add with TigerTag" tile and its ⓘ tip |
| `tagAddHint` / `tagAddUnknown` / `tagAddBlank` / `tagAddReplace` / `tagAddKnown` / `tagAddDone` / `tagAddReading` / `tagAddAlready` | Add with TigerTag: the waiting hint, the toast for a new chip scanned outside it, a blank chip, a chip placed before the view opened, one already in the inventory, one just added |
| `pcTagAddBanner` / `pcTagAddInfo` / `pcTagAddHoldTip` / `pcTagAddNeedPod` | Product card opened by scanning a written TigerTag(+) not in the inventory: the held "Add with {{tier}}" banner (replaces the burn while the chip is on the TigerPOD), its ⓘ, its hold tip, the bubble when the chip was lifted |
| `pcQrAddBanner` / `pcQrAddInfo` | Catalogue product card, nothing on the TigerPOD: "Add with TigerQR+", its ⓘ and hold tip — creates the spool and opens its QR label |
| `chipAutoUpdated` | Toast when a chip flagged "to update" is rewritten automatically as it lands on the TigerPOD |
| `chipAutoUpdating` | The spool card's update banner while that automatic rewrite runs ("Update in progress…"), its fill running by itself |
| `catEmptyFilteredTitle` / `catEmptyFilteredCta` | Catalogue empty state when the search finds products but the filter chips leave none, and its "Clear the filters" button (keeps the search) |
| `colorSearchBtn` / `colorSearchSub` / `colorSearchSubInv` | Colour search (Search and inventory views): the search bar's colour button, chip and card title / its subtitle in the Search views / in the inventory views (renderer/color-search.js) |
| `catBrandsTitle` / `catBrandsTip` / `catBrandsBtn` / `catBrandsSearch` / `catBrandsAll` / `catBrandsNone` / `catBrandsCount` / `catBrandsDone` / `catBrandsAskTitle` / `catBrandsAskSub` / `catBrandsAskCta` / `catBrandsElsewhereTitle` / `catBrandsYouFollow` / `catBrandsWithResults` / `catBrandsProducts` / `catBrandsFollow` / `catBrandsShowMore` / `catBrandsManageAll` | The catalogue's brands (Search views, `#catBrandsPanel`): card title and ⓘ, toolbar button (plural), search, All / None, picked count (plural), Done; the first-time ask (title, line, button); a search that only matches unfollowed brands (`_catElsewhereHTML`): the line (plural), "You follow", the list's heading, a brand's product count (plural), its follow key (`{{brand}}`), "Show the N others" (plural), the link to the panel |
| `colorSearchHex` / `colorSearchRal` / `colorSearchPhoto` | Colour search mode tabs (HEX code · RAL Classic · Photo) |
| `colorSearchPick` / `colorSearchNone` | The colour picker swatch's label / the current colour before one is picked |
| `colorSearchRalSearch` / `colorSearchRalNone` | RAL field placeholder / no RAL matches the words typed |
| `colorSearchRalWords` | The RAL search's word list, `word=english|…`: a colour word typed in the app's language read as the English RAL name word (the RAL names are English only). Not shown |
| `colorSearchPhotoDrop` / `colorSearchPhotoChoose` / `colorSearchPhotoClear` / `colorSearchPhotoHint` | Photo mode: drop zone, choose another, remove, "nothing is uploaded" hint |
| `colorSearchMax` (`{{n}}`) / `colorSearchMaxAria` / `colorSearchHelp` | ΔE ceiling slider label, its accessible name, what ΔE means |
| `colorSearchBand_same` / `_veryClose` / `_close` / `_near` / `_far` | tigersystem.io's ΔE bands (<1, <2, <5, <10, ≥10) |
| `colorSearchDeclared` (`{{code}}`) / `colorSearchMulti` | A result whose brand declared the RAL searched for / include multicolour toggle |

### Stats
| Key | Purpose |
|-----|---------|
| `statActive` | Active spools label (full) |
| `statPlus` | TigerTag+ label |
| `statDiy` | TigerTag label |
| `statTotal` | Total available label |
| `statActiveMini` `statPlusMini` `statDiyMini` `statTotalMini` | Collapsed sidebar labels |

### Table headers
`thUid` `thType` `thMaterial` `thBrand` `thName` `thWeight` `thCapacity` `thUpdated` `thRack` `thPosition` (the last two: .xlsx export columns)

### Debug panel
| Key | Purpose |
|-----|---------|
| `debugLabel` | Panel title |
| `debugNoReqs` | Empty state |

### Detail panel — sections
`sectionColors` (plural object) `sectionPrint` `sectionWeight` `sectionLinks` `sectionContainer` `sectionDetails` `sectionRaw`

### Detail panel — print settings
`lbNozzle` `lbBed` `lbDryTemp` `lbDryTime` `lbDensity`

### Weight section
| Key | Purpose |
|-----|---------|
| `weightOk` | Success result `{{wa}} {{w}} {{cw}}` |
| `weightOkTwin` | Twin updated suffix |
| `btnUpdate` | Update weight button |
| `btnEditManually` | Toggle manual input |
| `enterNumeric` | Validation error |

### Container picker
| Key | Purpose |
|-----|---------|
| `containerPickerTitle` | Modal title |
| `btnChangeContainer` | Change button label / tooltip |

### Feedback / errors
| Key | Purpose |
|-----|---------|
| `loadedSpools` | Plural `{{n}}` |
| `invalidKey` | Key validation error `{{r}}` |
| `networkError` | Generic network error |

### Links (detail panel)
`linkYt` `linkFood`

### Detail rows
`detUid` `detProductId` (TigerTag+ `id_product`, shown under UID) `detSeries` `detBrand` `detMaterial` `detDiameter` `detTagType` `detSku` `detBarcode` `detContainer` `detTwin` `detUpdated` `detManufactured`

### Badges
`badgeRefill` `badgeRecycled` `badgeFilled` `badgeDeleted`

### Auto-update
`updateDownloading` `updateReady` `btnRestartUpdate`

### Twin tag
`twinBadge` `twinTitle` `twinTabThis` `twinTabTwin`

### Time ago
`agoNow` `agoMin {{n}}` `agoHour {{n}}` `agoDay {{n}}` `agoMonth {{n}}` `agoYear {{n}}` (object with one/other in most locales)

### Friends system
| Key | Purpose |
|-----|---------|
| `friendsTitle` | Section title / sidebar button label |
| `friendsMyCode` | "My code" label above publicKey display |
| `regenConfirmTitle` / `regenConfirmText` | the window confirming "New code" (Friends card, Invite view): the old link, code and QR stop working |
| `friendsPublicLabel` | Public inventory toggle label |
| `friendsPublicSub` | Toggle sub-label ("Visible to everyone") |
| `friendsList` | "My friends" section heading |
| `friendsEmpty` | Empty state when no friends |
| `friendsAdd` | Add friend button |
| `friendsShopTitle` | Goodies shop button title (Friends panel bottom) |
| `friendsShopSub` | Goodies shop button subtitle (Support the project) |
| `friendRemove` | Remove friend button on each row |
| `friendReqSub` | Subtitle on incoming request modal ("wants to view your inventory") |
| `friendReqBlock` | Block button on request modal |
| `friendReqRefuse` | Decline button on request modal |
| `friendReqAccept` | Accept button on request modal |
| `addFriendTitle` | Add friend modal title |
| `addFriendSub` | Add friend modal subtitle |
| `addFriendSend` | Send request button |
| `friendSearching` | Preview state: searching |
| `friendNotFound` | Preview state: no user found |
| `friendSelf` | Preview state: own code entered |
| `friendRequestSent` | Success message after sending |

### Referrals (invite a friend)
Only the keys of the pay-on-active rule are listed here; the rest are the `referral*` / `notifReferral*` keys of `en.json`. `referralStep3Sub` (the 7-day e-mail window), `referralStep4` + `referralStep4Sub` (`{{n}}`, `{{cap}}`: the friend adds a first spool, what the referrer gets, paid referrals a month), `referralWaitActive` (`{{name}}`: under an invitee whose e-mail is confirmed but who is not active yet), `referralCapped` (`{{n}}`: the monthly limit is reached, paid next month), `referralTagline` (`{{n}}`), `notifReferralJoinedText`, `referralVerifyHint`, `referralMineSpool` (`{{n}}`: invitee with a confirmed e-mail and no spool yet), `referralWhoSub` (`{{e}}`), `referralCardHint`, `referralShareText` (`{{n}}`, the message the referrer shares), `referralEmptyInvite` (literal 3).

### Notification center (local notices)
| Key | Purpose |
|-----|---------|
| `notifPaxxTitle` | Paxx firmware release notice title (Snapmaker owners) |
| `notifPaxxText {{version}}` | Paxx release notice body — click opens the .bin download |

> ⚠️ This table is a snapshot and can drift as keys are added. The authoritative key set is the locale files themselves; `npm run i18n:check` is the source of truth for "do all 12 locales agree". When you add keys via `npm run i18n:add`, append them to the relevant section here too.

### AI assistants: online connections (used by the Access and security view)
The old My profile section (`stgMcp*`, `eacMcpRow`, `eacMcpWeb*`) is gone: set-up lives in the AI assistant window. Kept, because the Access and security view still lists and cuts the online connections with them: `eacMcpGrantsNone`, `eacMcpGrantsLoading`, `eacMcpGrantsErr`, `eacMcpGrantSince` (`{{date}}`), `eacMcpGrantUsed` (`{{ago}}`), `eacMcpGrantUnnamed`, `eacMcpGrantCut`, `eacMcpGrantCutTip`

### AI assistant window (guided set-up, live feed, undo)
`aiTitle`, `eacAiLinkText`, `eacAiLinkBtn` (My profile card leading to the page), `aiNew`, `aiWelcomeKicker`, `aiWelcomeTitle`, `aiWelcomeText`, `aiPickAssistant`, `aiUseBoth` (line under it: both ways and several assistants at once), `aiBadgeMorePowerful` (the With Tiger Studio group's pill; online uses `recommendedBadge`), `aiCmpOpen` (the "Compare the two" link), `aiCmpTitle` (its window's title), `aiCmpBoth` (the table's third column), `aiCmpClosed`, `aiCmpStock`, `aiCmpWrite`, `aiCmpWiki`, `aiCmpTicket`, `aiCmpLabels`, `aiCmpPrint`, `aiCmpGuide`, `aiCmpPrinters` (its rows), `aiCmpYes`, `aiCmpNo` (the ✓ / — marks, read aloud), `aiDemoLabel`, `aiDemoPlaceholder`, `aiDemoDesktop`, `aiDemoPhone`, `aiDemoQ1`…`aiDemoA3` (the welcome's demo chat), `aiCaseHome`, `aiCaseFriends`, `aiCasePro`, `aiCaseSites` (demo case tabs), `aiDemoHomeQ4`…`aiDemoSitesA3` (case study lines; Pro case: `aiDemoProQ1`, `aiDemoProA1`, `aiDemoProQ5`…`aiDemoProA6`, `aiDemoBizQ1`…`aiDemoBizA4`), `aiCaseHelp` (Help tab), `aiDemoHelpQ1`…`aiDemoHelpA3` (Help case lines), `aiOtherTile`, `aiOtherApp`, `aiConnectManual`, `aiConnectGeminiCli`, `aiCopyCommand`, `aiWaitGeminiCli`, `aiTroubleGeminiCliHelp`, `aiGeminiWebLimits` (Gemini CLI command step, wait and trouble lines; Gemini web limits note), `aiCopyConfig`, `aiOpenGuideAny`, `aiOpenApp`, `aiOpenTerminal` (setup last step buttons; `{{app}}` = the assistant's name), `aiConfigSecret`, `aiWaitManual`, `aiTroubleManual`, `aiTroubleManualHelp`, `aiMarkWho`, `aiMarkWhere`, `aiMarkRights`, `aiMarkConnect`, `aiNoneLink`, `aiConnectTitleLocal`, `aiConnectTitleWeb`, `aiCopyAddress`, `aiAddressCopied`, `aiOpenGuide`, `aiWaitLocal`, `aiWaitWeb`, `aiWaitingFor`, `aiTroubleLocal`, `aiTroubleHelp`, `aiRetry`, `aiBack`, `aiNext`, `aiQWho`, `aiNoneHint`, `aiGetClaude`, `aiQWhere`, `aiWhereLocal`, `aiWhereLocalSub`, `aiWhereWeb`, `aiWhereWebSub`, `aiGrantSwitchNote` (note under the access switch: start a new chat after a change), `aiQRights`, `aiRightsRead`, `aiSegRead`, `aiRightsWrite` (the Access step's two-way switch: left half `aiSegRead`, right half `aiRightsWrite`; `aiRightsRead` = the full "read only" label), `aiConnectLocal`, `aiConnectLocalBtn`, `aiConnectWeb`, `aiWaitPrompt`, `aiWaitDone`, `aiConnectedTitle`, `aiConnectedLocal`, `aiConnectedWeb`, `aiConnectedGo`, `aiStatusLocal`, `aiStatusOff`, `aiStatusRead`, `aiStatusWrite`, `aiStatusWeb`, `aiTryTitle`, `aiTryDone`, `aiTryStock`, `aiTry3mf`, `aiTryLow`, `aiTryWeight`, `aiFeedTitle`, `aiFeedEmpty`, `aiFeedWebNote`, `aiChangesTitle`, `aiUndo`, `aiUndone`, `aiUndoFailed`, `aiAnother`, `aiPageSub`, `aiManageAccess`, `aiTry3mfHint`, `aiNoChanges`

Activity feed and history (what the assistant did, shown in the feed and the changes list). Event labels: `aiEvRefused`, `aiEvSearch`, `aiEvResults` (plural, `{{n}}`), `aiEvResultsFor` (plural, `{{n}}`, `{{q}}`), `aiEvSpool`, `aiEvSummary`, `aiEvSpoolsKg` (plural, `{{n}}`, `{{kg}}`), `aiEvRacks`, `aiEvFree`, `aiEvFreeN` (plural), `aiEvPrinters`, `aiEvCatalog`, `aiEvMatch`, `aiEvMatchN` (`{{ok}}`, `{{n}}`), `aiEvIdentify`, `aiEvLabel`, `aiEvCreated` (plural), `aiEvRackCreated`, `aiEvOther`, `aiEvUndone`. Refusal reasons (lowercase, after "Refused"): `aiReasonReadOnly`, `aiReasonLimit`, `aiReasonNotFound`, `aiReasonOther`. Field names (shown as "Product · Weight left"): `aiFieldWeight`, `aiFieldNote`, `aiFieldTags`, `aiFieldTd`, `aiFieldContainer`, `aiFieldPlace`, `aiFieldPriceHt`, `aiFieldBuyLink`, `aiFieldMinStock`, `aiFieldProductNote`, `aiFieldLinks`, `aiFieldRackName`, `aiFieldRackSub`. Values: `aiValNotStored`, `aiValLinks` (plural), `aiValProduct`. History window: `aiHistoryTitle`, `aiHistoryBtn`, `aiHistorySub`, `aiAccessTitle`, `aiAccessSub`, `aiAccessPrivacy`, `aiToggleRead`, `aiRenewKey`, `aiRenewKeyHint`, `aiRenewKeyDone`. Guide mode: `aiScreenToggle`, `aiScreenToggleSub`, `aiScreenBanner`, `aiScreenStop`, `aiEvShowView`, `aiEvOpenCard`, `aiEvHighlight` (plural), `aiEvShot`, `aiEvShotHidden` (plural), `aiEvReadScreen`. Support tools (`renderer/ai/support-tools.js`): the feed `aiEvWiki`, `aiEvWikiPage`, `aiEvTickets`, `aiEvTicket`, `aiEvTicketDraft`, `aiEvReplyDraft`, `aiEvTicketOpened` (`{{n}}`), `aiEvTicketReplied` (`{{n}}`).

### Web build (Tiger Studio Web)
Install as an app (sidebar, web only): `sbInstallBtn`, `installIosHint` (iOS: Share → Add to Home Screen)

### Tiger Quests (renderer/quests/index.js)
Window and pill: `questsTitle`, `questsToday`, `questsJourney`, `questsOpenApp`, `questsFullSet`, `questsStreak` (`{{n}}`), `questsMissionDone`, `questsFullSetDone`, `questsLevelDone`, `questsWon`, `questsWaiting`, `questsLocked` (`{{xp}}`), `questsProgress` (`{{n}}`, `{{total}}`), `questsComingSoon`, `questsLoading`

Streak card week row: `questsWeekThis`, `questsWeekLast`, `questsWeekNext` (the week shown; older or later weeks are a date range from `Intl`), `questsWeekShowPrev` / `questsWeekShowNext` (the arrows' aria-labels); the Week | Month switch `questsViewWeek`, `questsViewMonth` (`questsStreakViewAria` on the switch); the month calendar `questsMonthShowPrev` / `questsMonthShowNext` (arrows), `questsMonthWon`, `questsMonthFrozen` (plurals, `{{n}}`, under the month's name), `questsMonthPaliers` (plural: a month not started yet).

Streak freezes info popover (`freezeRuleHtml`): `questsFreezeRuleOwn` (`{{n}}` days), `questsFreezeRuleBonus`, `questsFreezeRuleUse`, `questsFreezeSlotsTitle` (the badge table's title), `questsFreezeGivePalierCol` (its "to give each milestone" column); beside the older `questsFreezeOwn`, `questsFreezeBonus`, `questsFreezeBadgeCol`, `questsFreezeMeltRule` (plural), `questsFreezeGiveCol`.

Built from ids (dynamic): daily missions `questDaily_<id>` (`findBrand` takes `{{brand}}`, `filterMaterial` takes `{{material}}`), journey actions `questAct_<level>_<action>` (e.g. `questAct_d1_displayName`, 85 keys), level themes `questLevel_d1`…`questLevel_e5` and `questLevel_m1`…`questLevel_m5` (the Mountaineer rank), ranks `questRank_1`…`questRank_20` and their worlds `questWorld_1`…`questWorld_20`. XP history parts: `xpAch_daily`, `xpAch_updates`, `xpAch_journey`.

### TigerSquad country league (account modal → Ligue des pays)
`squadCountryChange` (the button beside the current flag); under it `squadCountryLockHint`, `squadCountryLockedUntil` (`{{date}}`) or `squadCountryPending` (`{{country}}`, `{{date}}`: a pick the 30-day lock still holds back); and its window: `squadCountryPickTitle`, `squadCountryPickSub`, `squadCountryCurrent`, `squadCountryDetected` (badge when the flag is the auto-detected one), `squadCountrySearch`, `squadCountryLockTitle` (`{{n}}` days), `squadCountryPickWarn` (the lock line), `squadCountryConfirm` (`{{country}}`, the held button), `squadCountryPickNone` (the button before a pick), `squadCountryKeep`

### Trophies (renderer/quests/trophies.js)
Generic labels only: `trophyTier_<tier>`, `trophyFamilyAll`, `trophyFilter_<all|got|locked>`, `trophyHidden`, `trophyHiddenHow`, `trophySeenAt` (`{{name}}`: the friend who revealed it), `trophyUnlocked`, `trophySeeAll`… No `trophy_<id>` / `trophyHow_<id>` / `trophyFamily_<family>` key: each trophy's name and mission and each family's label come from the backend (`trophyCatalog.json`, `trophyFamilies.json` → cdn catalogue, `trophyCards`), see `docs/TROPHIES.md`.

### Anycubic Cloud session (renderer/printers/anycubic/index.js)
`acuCloudAuthSoon` (plural, `{{n}}` days: banner on the printer's live block from 14 days before the token's `exp`), `acuCloudAuthSoonToast` (plural, `{{n}}`: one toast per launch in the last 7 days), `acuCloudAuthExpired` (banner once the session has ended), `acuCloudBadgeExpired` (the printer badge), `acuCloudCamExpired` (in the camera box), `acuCloudReconnect` (the banners' key and the sign-in panel's title in reconnect mode), `acuCloudTokenStale` (toast when the cloud rejects the token), `acuCloudTokenRefreshed`.

### Detached camera wall window (renderer/cam/cam.js)
That window reads the locale files itself (`../locales/<lang>.json`, language from `?lang=` and the `cam:lang` IPC): `camWindowTitle` (heading and window title), `camWindowWaiting` (before the first list), `camWindowCount` (plural, `{{n}}`), `camWindowOffline`, `camWindowUnknown`; the empty wall reuses `camWallEmptyTitle`.

### Printers board: all cameras at once (renderer/inventory.js `_syncCamAllKey`)
One key on the board's bar: `boardCamAllLabel` beside a pause or play icon, with `boardCamStopAll` (pause, while a feed plays) or `boardCamPlayAll` (play, while one could be played) as its aria-label; a paused external camera card reuses `boardCamPlay` on its play key.

### Series sections (inventory and catalogue grids, Colours | Series)
The Colours | Series selector: `gridGroupColors`, `gridGroupSeries`, its aria-label `gridGroupAria`. A heading shows the series name, the brand and the count (no key); `seriesNone` names the section of products without a series. The inventory sort menu's Series entry reuses `thSeries`.

### Barcode / QR scanner anywhere (renderer/inventory.js `_codeScanned`)
`scanUnknownCode` (`{{code}}`): a scan outside any field that no spool and no catalogue product carries.

### Brother QL on the network (renderer/labels/index.js `printerChooser`, ql-printer.js)
`labelNetTitle` (the window's network section), `labelNetSearch` / `labelNetNone` (the mDNS look and its empty answer), `labelNetAddressPh` / `labelNetAdd` (an address typed), `labelNetNoAnswer` (`{{host}}`), `labelNetNoRoll`, `labelNetError` (the print's message line). The window's title `labelBlePickTitle` covers both kinds of printer.

### Label card: sheet and copies (renderer/labels/index.js)
`labelSheet` (the choice's heading), `labelSheetLabel` / `labelSheetCorner` / `labelSheetGrid` (its three options), `labelCopies` (the − n + control's aria-label), `labelSheetCount` (plural on `{{n}}` sheets, `{{labels}}`), `labelBatchPngSvg` (a batch's hint: PNG and SVG one spool at a time).

### Bambu Lab: skip objects, LAN (renderer/printers/bambulab/skip-dialog.js)
`bblSkipRow` (the button's tip and the window's title), `bblSkipHelp` (how to pick), `bblSkipPlate` (the plate picture's label), `bblSkipAlready` (an object already skipped), `bblSkipNone` (the held button with nothing ticked), `bblSkipGo` (`{{n}}`: the held button), `bblSkipNote` (irreversible), `bblSkipAsking`, `bblSkipOk`, `bblSkipNoReply` (the printer did not echo `s_obj`: Developer Mode hint), `creSkipNoReply` (the same for a Creality, which refuses the object it is printing at that moment); the window is shared by both brands (renderer/printers/skip-dialog.js).

### Bambu Lab: reported problems (renderer/printers/bambulab/errors.js)
`bblErrTitle` (the banner under the job), `bblErrCode` (`{{code}}`: the banner and the board's job widget), `bblErrWiki` (the link), `bblErrMod_ams` / `bblErrMod_toolhead` / `bblErrMod_mc` / `bblErrMod_mainboard` / `bblErrMod_camera` (the module an HMS code names).

### Rack row and column names (renderer/inventory.js `_renderRackLabelInputs`, #286)
`rackColor`, `rackColorNone` (the rack's colour in its side card; the presets are named by `themeColor_*`), `rackLabelsToggle` (the disclosure under the rack's dimensions), `rackLabelsHint`, `rackLevelLabels`, `rackPositionLabels` (the two field labels), `rackLabelsDuplicate` (Save refused: two rows or two columns show the same name).

### Link a past donation (renderer/inventory.js `_claimSupport`)
`supportClaimToggle`, `supportClaimPh`, `supportClaimBtn`, `supportClaimBusy`; the answers to `claimSupport`'s status: `supportClaimOk` (`granted`: Gold), `supportClaimLinked` (`linked`: tied to the account, linked donations under 5 in all — no amount, no badge), `supportClaimNotFound`, `supportClaimTaken`, `supportClaimError` (anything else).

### TigerSquad next level (renderer/inventory.js `_squadNextLevelHTML`; also the Quêtes du jour card `squadNextCardHtml`)
`xpNextTitle` ("Become {{tier}}": only the next level, its badge alone), `xpNextCount`, `xpNextJoin` (→ Bronze), `xpNextSilverHow` + `xpNextOrGold` (→ Silver, the donation shortcut), `xpNextGoldHow` (→ Gold: donations adding up to 5) and `xpNextPlatinumHow` (→ Platinum: donations adding up to 25, first, with the button), each with `xpNextAnyCurrency` under it; Platinum's other way after `orLabel`: `xpNextOrPlatinum` (50 TigerTag+ Certified) over `xpNextCertifiedHow`, with the count and its bar, `xpNextTop`; the level rules `squadRule_bronze` … `squadRule_platinum`. No amount nor donation progress is ever shown.

### Public review window (renderer/inventory.js `_askReview`)
`reviewAskTitle`, `reviewAskText`, `reviewAskWhere` (the small "public review · on Trustpilot" line), `reviewAskYes` (opens the Trustpilot review page, never asked again), `reviewAskLater` (asked again the next day, without saying so): the window asking, after a week of use, for an honest review on Trustpilot (no question before it, nothing given in return).

### TigerSquad next-step moments
`squadHowShort_<tier>` (bronze, silver, gold, platinum — appended to `themeStyleLocked` on a locked colour style or the intensity slider), `questsStreakLostGold` (`{{days}}`: a streak gone out below Gold, `repairStripHtml`) and its button `questsBecomeGold` (members below Gold; a non-member sees `squadJoin`), `questsFreezeErrSquad` (buying a freeze outside the TigerSquad). The flame-out window (`renderer/quests/index.js` `askRelight`): `questsFlameOutTitle`, `questsFlameOutRelight` (Gold / Platinum, button `questsFreezeRepair`), `questsFlameOutGold` (below Gold, button `questsBecomeGold` or `squadJoin`), `squadLaterCta`. The next level offered to a member (`_squadUpsell`: feedback panel card, support menu row, account menu): `xpNextTitle`, `squadHowShort_<tier>`, and the buttons `questsBecomeGold` / `squadBecomePlatinum`.

### Support window below Gold (renderer/inventory.js `_askSupport`)
`supportAskTitle`, `supportAskText`, `supportAskWhy1` (what a gift pays for), `supportAskWhy2` (Gold from 5 €, with its badge), `supportAskWhy3` (Platinum from 25 €, with its badge), `supportAskYes` (opens the support chooser), `supportAskTransparency` (the Hub's transparency page), and `reviewAskLater` for "Later".

### Which spool is loaded in a slot (renderer/inventory.js, `renderer/printers/*/index.js`, #186)
`sectionLoadedIn` (the spool card's own section), `loadedInOpenTip`, `slotLinkedTip` (`{{spool}}`: the bay's hover), `slotLinkedWeight` (`{{w}}`: remaining, appended to that hover), `slotLinkTitle`, `slotLinkSpool` / `slotLinkTag` / `slotLinkWeight` / `slotLinkMachine` / `slotLinkMachineEmpty` / `slotLinkSince` (the bay's card), `slotUnload` (forget the link — not a command to the machine), `slotMove` (the bay's card: pick another bay) and `slotUnloaded` (`{{slot}}`: the confirmation) / `slotUnloadedHome` (same, when the spool went back to its rack place), `slotMenuTitle` / `slotMenuUnload` (`{{slot}}`) / `slotMenuLock` / `slotMenuUnlock` (the right-click menu on a spool: machines, then bays), `slotInMachine` (`{{slot}}`: a rack slot's hover when its spool is in a machine), `rackMachineNoSlots` (a machine's card on the Storage board before it ever reported its bays), `toolSendToSlot` + `toolSendToSlotTip` (the spool card's toolbox), `slotPickTitle` (`{{spool}}`) / `slotPickHint` / `slotPickNoPrinter` / `slotPickFree` / `slotPickCurrent` / `slotPickCancel` (the window with every machine and its bays), `slotAssigned` (`{{spool}}`, `{{slot}}`: the confirmation when the machine takes no such command), `slotAssignedSent` / `slotSendFailed` / `slotSendOffline` (same params: the machine got the spool's settings / refused them / is offline), `slotResend` (the retry on a bay whose machine reports another colour) and `slotResent` (`{{spool}}`, `{{slot}}`: its confirmation). The filament sheets share `slotSheetSpool` (the line's label), `slotSheetNone` (nothing recorded), `slotSheetClear` (the picker's first row: forget it) and `slotSheetTip` (the line's tooltip).

`sectionPrints` (the "Prints" card on a spool's detail panel and on a printer's side card), `boardPrintsTitle` (the printer board's history widget and its ⋮ switch), `printsTotal` (`{{g}}`: the grams printed in total, the cost follows), `printsNone` (the history widget with nothing logged yet), `printUsedSpool` (`{{g}}`, `{{spool}}`, `{{cost}}` = " · 0,48 €" or empty: the toast when a finished print took filament off a spool), `printUsedUnassigned` (`{{printer}}`, `{{g}}`: the toast when the used amount could not be tied to one spool).

### Menu bar monitor (renderer/monitor/, `docs/MONITOR.md`)
Panel: `monTitle` (also the icon menu's first line), `monRunning` (plural, `{{n}}`), `monEmpty`, `monPausedFilament`, `monPausedProblem`, `monDoneAt` (`{{time}}`), `monPct` (`{{n}}`: a percentage written the language's way), `monFile`, `monLeft`, `monStop` (read aloud), `monOpenPrinter`. Its settings: `monDemo`, `monDemoInfo`, `monShown`, `monNoneShown` (the list when every printer is hidden). Notifications: `monNoFile` (stands for the file when the printer gives none), `monNotifDoneTitle`, `monNotifFailedTitle`, `monNotifPausedTitle` (`{{name}}`), `monNotifDoneBody`, `monNotifFailedBody`, `monNotifFilamentBody`, `monNotifProblemBody` (`{{file}}`, `{{pct}}`). Settings card: `stgWindowTitle`, `stgMenuBarTitle`, `stgMenuBarSub` (macOS), `stgCloseToTrayTitle`, `stgCloseToTraySub` (Windows / Linux), `stgOpenAtLoginTitle`, `stgOpenAtLoginSub`, `stgNotifyPrintsTitle`, `stgNotifyPrintsSub`.
