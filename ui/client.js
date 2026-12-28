/**
 * readkit — 右侧栏「读书库」单面板阅读工作台（Client 端）。
 *
 * 一个面板的视图栈：书架 → 目录 → 阅读器 → 插图本；生词本 / 复习为同级视图。
 * 原文、译文、中外对照、中混英、英混中、难词注释都在阅读器顶部的模式栏里；
 * 翻译、插图本、问问 AI 都在面板内完成，不再新开对话或跳转会话。
 * 阅读原文不经过模型、不占上下文；只有用户显式点击的动作才会调用模型。
 */
window.__ModuleLoader__.load({
  id: 'dsh-readkit',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useState, useEffect, useRef, useCallback, useLayoutEffect } = React

    // INSERT READER HERE

    return panelModule()
  },
})
