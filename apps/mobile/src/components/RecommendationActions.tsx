import React, {useState, useEffect} from 'react';
import {Text, View, Pressable} from 'react-native';
import {useQuery} from '@tanstack/react-query';
import type {CoachPick} from '@anodos/local-core';
import type {MlRecommendedProblem} from '@anodos/ml';
import {localizeTopicTag} from '@anodos/training';
import {TYPOGRAPHY} from '@anodos/design-tokens';
import {useI18n} from '../providers/I18nProvider';
import {useTheme} from '../providers/ThemeProvider';
import {useAuth} from '../providers/AuthProvider';
import {useLocalCore} from '../providers/LocalCoreProvider';
import {DetailSheet} from './DetailSheet';
import {SurfaceCard} from './UiPrimitives';

function Option({text,onPress,id,active=false}:{text:string; onPress:()=>void; id?:string; active?:boolean}) {
  const {theme:{colors}}=useTheme();
  return <Pressable accessibilityRole="button" accessibilityState={{selected:active}} testID={id}
    onPress={onPress} style={({pressed})=>({minHeight:44,justifyContent:'center',paddingHorizontal:12,
      borderRadius:14,opacity:pressed?0.65:1,backgroundColor:active?colors.brandPrimary:colors.surfaceSubtle})}>
    <Text style={[TYPOGRAPHY.caption,{fontWeight:'700', color:active?colors.textOnAccent:colors.brandPrimary}]}>{text}</Text>
  </Pressable>;
}

export function RecommendationActions({item}:{item:MlRecommendedProblem}) {
  const {theme:{colors}}=useTheme();
  const {t,locale,rtlRow,rtlText}=useI18n();
  const {activeHandle}=useAuth();
  const {repo,bumpTrainingRevision,preferences}=useLocalCore();
  const [open,setOpen]=useState(false);
  const [hint,setHint]=useState(false);
  const [error,setError]=useState(false);
  const [skipped,setSkipped]=useState(false);
  const ar=locale==='ar';
  const {evidence:e,problemKey:key}=item;
  const learn=preferences?.mlEnabled && repo && activeHandle;
  useEffect(()=>{
    if (learn) void repo.rememberPick(activeHandle,item).catch(()=>setError(true));
  },[repo,learn,activeHandle,item]);
  async function skip(){
    if(!repo || !activeHandle || skipped) return;
    try {
      await repo.rememberPick(activeHandle,item);
      const pick=(await repo.picks(activeHandle)).find(p=>p.problem===key && p.outcome==='recommended');
      if(!pick) throw new Error();
      await repo.respondToPick(activeHandle,pick.id,'skip');
      setSkipped(true);
      bumpTrainingRevision();
    } catch {setError(true)}
  }
  const body=[TYPOGRAPHY.body,rtlText,{color:colors.textPrimary}];
  if(!e || !item.problemKey) return null;
  return <>
    <View style={[rtlRow,{flexWrap:'wrap',gap:8}]}>
      <Option text={t('train.whyPick')} id={'why-'+key} onPress={()=>setOpen(true)} />
      {learn && !e.priorFails && !skipped ? <Option text={t('train.feedbackSkip')} id={'skip-'+key} onPress={()=>void skip()}/> : null}
    </View>
    {error && <Text accessibilityRole="alert" style={body}>{t('common.errorGeneric')}</Text>}
    <DetailSheet visible={open} title={t('train.whyPick')} subtitle={'⁦'+key+' · '+item.name+'⁩'}
      onClose={()=>{setOpen(false);setHint(false)}}>
      <View style={{gap:14}}>
        <Text style={body}>{ar?item.reasonAr:item.reasonEn}</Text>
        <Text style={body}>{t('train.problemDifficulty',{rating:item.rating!})}
          {e.rating!=null?'  ·  '+t('home.currentRating')+' '+e.rating:''}</Text>
        {e.intent!=='practice' && <Text style={body}>{ar?'الصعوبة المستهدفة لهذا التدريب '+e.target:'Target difficulty for this practice session '+e.target}</Text>}
        {e.sample>0 && e.intent!=='foundation' && <Text style={body}>{ar?'حصيلتك في آخر مسائل هذه المهارة ⁦'+e.solved+' / '+e.sample+'⁩.':
          'You solved '+e.solved+' of your last '+e.sample+' problems in this skill.'}</Text>}
        <Text style={body}>{e.sample<5 ? (ar?'الثقة محدودة لأن سجل التدريب في هذه المهارة قصير.':'Limited confidence. There is little practice history for this skill.') :
          (ar?'يعتمد تقدير مستواك في هذه المهارة على آخر محاولاتك المسجّلة.':'This skill estimate uses your recent recorded attempts.')}</Text>
        {e.adaptation && <Text style={body}>{ar
          ? 'في سجلّك الأخير حللت خلال 24 ساعة من أول محاولة ⁦'+e.adaptation.wins+' من '+e.adaptation.n+'⁩ مسألة. استخدمنا هذه الحصيلة مع صعوبة المسألة لاختيار تحدٍّ يناسبك.'
          : 'You solved '+e.adaptation.wins+' of '+e.adaptation.n+' recent problems within 24 hours of the first attempt. We used this record and the difficulty to balance challenge and practice.'}</Text>}
        {e.shortSession && <Text style={body}>{ar?'أعطينا الأولوية لصعوبة أقل لأن وقتك اليومي قصير.':'Your short daily practice window favours a lighter task.'}</Text>}
        {e.feedbackShift!==0 && <Text style={body}>{e.feedbackShift>0 ?
          (ar?'رفعت تقييماتك السابقة مستوى التحدي قليلاً.':'Your feedback nudged the difficulty up.') :
          (ar?'خفّضنا الصعوبة قليلاً بناءً على تقييماتك.':'Your feedback nudged the difficulty down.')}</Text>}
        {item.tags.length ? hint ? <Text style={body}>{localizeTopicTag(item.topicFocus,locale)}</Text> :
          <Option text={t('train.revealSkill')} onPress={()=>setHint(true)} /> :
          <Text style={body}>{ar?'لم تُحدّد مهارة هذه المسألة.':'Topic information is missing.'}</Text>}
      </View>
    </DetailSheet>
  </>;
}

export function AttemptReview(){
  const {activeHandle}=useAuth();
  const {repo,preferences,cfDataRevision,trainingRevision,bumpTrainingRevision}=useLocalCore();
  const {t,locale,rtlRow,rtlText}=useI18n();
  const {theme:{colors}}=useTheme();
  const [edit,setEdit]=useState(false);
  useEffect(()=>{setEdit(false);setMessage('')},[activeHandle]);
  const [message,setMessage]=useState('');
  const {data}=useQuery({
    queryKey:['coach-attempts',activeHandle,cfDataRevision,trainingRevision],
    enabled:Boolean(repo && activeHandle && preferences?.mlEnabled),
    queryFn:async()=>(await repo!.picks(activeHandle!)).filter(p=>['solved','unsolved'].includes(p.outcome))
      .sort((a,b)=>(JSON.parse(b.attempts).at(-1)?.time??0)-(JSON.parse(a.attempts).at(-1)?.time??0))
  });
  if(!preferences?.mlEnabled || !data?.length) return null;
  const pending=data.find(p=>!p.feedback);
  const pick=pending ?? data[0]!;
  const options=[
    ['easy',t('train.feedbackTooEasy')],['suitable',t('train.suitable')],
    ['hard',t('train.feedbackTooHard')],['dismissed',t('train.dismissRating')]
  ] as const;
  const body=[TYPOGRAPHY.body,rtlText,{color:colors.textPrimary}];
  async function save(row:CoachPick,value:NonNullable<CoachPick['feedback']>,label:string){
    try {
      await repo!.respondToPick(activeHandle!,row.id,value);
      setEdit(false);
      setMessage(value==='dismissed'?'':t('train.feedbackSaved',{label}));
      bumpTrainingRevision();
    } catch {setMessage(t('common.errorGeneric'))}
  }
  return <SurfaceCard>
    {message ? <Text accessibilityLiveRegion="polite" style={body}>{message}</Text>:null}
    {pending || edit ? (pending ? [pick]:data).map(row=><View key={row.id} style={{gap:8}}>
      <Text style={body}>{'⁦'+row.problem+'⁩ · '+(row.outcome==='solved'?(locale==='ar'?'محلولة':'Solved'):(locale==='ar'?'لم تُحل بعد':'Unsolved'))+' · '+(locale==='ar'?'المحاولات ':'Attempts ')+JSON.parse(row.attempts).length}</Text>
      <Text style={body}>{t('train.rateAttempt')}</Text>
      <View style={[rtlRow,{gap:8,flexWrap:'wrap'}]}>{options.map(([value,label])=>
        <Option key={value} id={'rate-'+value+'-'+row.problem} active={row.feedback===value} text={label} onPress={()=>void save(row,value,label)}/>)}</View>
    </View>):null}
    {!pending && <Option id="edit-feedback" text={edit?t('common.close'):t('train.editRating')} onPress={()=>setEdit(!edit)}/>}
  </SurfaceCard>
}
