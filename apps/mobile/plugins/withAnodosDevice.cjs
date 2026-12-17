const fs = require('node:fs/promises');
const path = require('node:path');
const { withAndroidManifest, withDangerousMod, withMainActivity, withMainApplication } = require('expo/config-plugins');

const widgets = ['StreakCompact', 'WeeklyStreak', 'ActivityCalendar'];
const main = 'com.anodos.app.MainActivity';
const launcher = 'android.intent.category.LAUNCHER';

module.exports = function withAnodosDevice(config) {
  config = withMainApplication(config, (result) => {
    const anchor = '// add(MyReactNativePackage())';
    if (!result.modResults.contents.includes('add(AnodosDevicePackage())')) {
      if (!result.modResults.contents.includes(anchor)) throw new Error('ANODOS native package insertion point missing');
      result.modResults.contents = result.modResults.contents.replace(anchor, 'add(AnodosDevicePackage())');
    }
    return result;
  });
  config = withMainActivity(config, (result) => {
    const anchor = 'super.onCreate(null)';
    if (!result.modResults.contents.includes('AnodosDevice.seedWindow(this)')) {
      if (!result.modResults.contents.includes(anchor)) throw new Error('ANODOS launch insertion point missing');
      result.modResults.contents = result.modResults.contents.replace(anchor, anchor + '\n    AnodosDevice.seedWindow(this)');
    }
    return result;
  });
  config = withAndroidManifest(config, (result) => {
    const app = result.modResults.manifest.application[0];
    const activity = app.activity.find((entry) => ['.MainActivity', main].includes(entry.$['android:name']));
    activity['intent-filter'] = (activity['intent-filter'] ?? []).filter(filter =>
      !filter.category?.some(category => category.$['android:name'] === launcher));
    const aliases = app['activity-alias'] ?? [];
    for (const [name, icon, enabled] of [['FocusLauncher', '@mipmap/ic_launcher', true], ['ContestLauncher', '@drawable/anodos_contest_icon', false]]) {
      const qualified = 'com.anodos.app.' + name;
      if (!aliases.some(entry => entry.$['android:name'] === qualified)) {
        aliases.push({
          $: { 'android:name': qualified, 'android:targetActivity': main, 'android:exported': 'true',
            'android:enabled': String(enabled), 'android:icon': icon },
          'intent-filter': [{ action: [{ $: { 'android:name': 'android.intent.action.MAIN' } }],
            category: [{ $: { 'android:name': launcher } }] }],
        });
      }
    }
    app['activity-alias'] = aliases;
    app.receiver ??= [];
    for (const [index, name] of widgets.entries()) {
      const qualified = 'com.anodos.app.' + name;
      if (app.receiver.some(entry => entry.$['android:name'] === qualified)) continue;
      app.receiver.push({
        $: { 'android:name': qualified, 'android:exported': 'false',
          'android:label': '@string/anodos_widget_' + ['compact', 'weekly', 'calendar'][index] },
        'intent-filter': [{ action: ['android.appwidget.action.APPWIDGET_UPDATE', 'android.intent.action.TIMEZONE_CHANGED', 'android.intent.action.DATE_CHANGED', 'android.intent.action.MY_PACKAGE_REPLACED', 'android.intent.action.BOOT_COMPLETED'].map(name => ({ $: { 'android:name': name } })) }],
        'meta-data': [{ $: { 'android:name': 'android.appwidget.provider',
          'android:resource': '@xml/anodos_widget_' + name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase() } }],
      });
    }
    return result;
  });
  return withDangerousMod(config, ['android', async (result) => {
    const project = result.modRequest.projectRoot;
    const mainDir = path.join(result.modRequest.platformProjectRoot, 'app', 'src', 'main');
    const source = path.join(__dirname, 'anodos-device');
    const kotlin = path.join(mainDir, 'java', 'com', 'anodos', 'app');
    const res = path.join(mainDir, 'res');
    await fs.mkdir(kotlin, { recursive: true });
    await fs.copyFile(path.join(source, 'AnodosDevice.kt'), path.join(kotlin, 'AnodosDevice.kt'));
    await fs.cp(path.join(source, 'res'), res, { recursive: true });
    const drawable = path.join(res, 'drawable-nodpi');
    await fs.mkdir(drawable, { recursive: true });
    await fs.copyFile(path.join(project, 'assets/living-spectrum/contest.png'), path.join(drawable, 'anodos_contest_mark.png'));
    await fs.copyFile(path.join(project, 'assets/living-spectrum/focus.png'), path.join(drawable, 'anodos_focus_mark.png'));
    return result;
  }]);
};
