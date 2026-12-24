import test from 'node:test';
import assert from 'node:assert/strict';
import { detectWorkspaceNavigation, isNavigationOnlyRequest } from '../src/assistant-intents.js';

test('short contextual section changes are understood', () => {
  assert.equal(detectWorkspaceNavigation('on automation'), 'automations');
  assert.equal(detectWorkspaceNavigation('on automations'), 'automations');
});

test('overview requests, including common spelling mistakes, open the home dashboard', () => {
  assert.equal(detectWorkspaceNavigation('open overview'), 'home');
  assert.equal(detectWorkspaceNavigation('open owerview'), 'home');
  assert.equal(detectWorkspaceNavigation('open owervew'), 'home');
  assert.equal(detectWorkspaceNavigation('take me to the dashboard'), 'home');
});

test('explicit workspace navigation phrases map to the right destination', () => {
  assert.equal(detectWorkspaceNavigation('go to automations'), 'automations');
  assert.equal(detectWorkspaceNavigation('open my posting calendar'), 'calendar');
  assert.equal(detectWorkspaceNavigation('show analytics'), 'analytics');
  assert.equal(detectWorkspaceNavigation('take me to connected accounts'), 'accounts');
  assert.equal(detectWorkspaceNavigation('open the video workflow'), 'team-video');
});

test('ordinary questions and negated requests do not cause navigation', () => {
  assert.equal(detectWorkspaceNavigation('How are my automations doing?'), null);
  assert.equal(detectWorkspaceNavigation('Do not open automations'), null);
  assert.equal(detectWorkspaceNavigation('Write a caption for a post'), null);
});

test('navigation is only a shortcut when there is no follow-on task', () => {
  assert.equal(isNavigationOnlyRequest('go to automations'), true);
  assert.equal(isNavigationOnlyRequest('open overview'), true);
  assert.equal(isNavigationOnlyRequest('go to automations and check my Instagram rules'), false);
  assert.equal(isNavigationOnlyRequest('open analytics and check account results'), false);
});
