import GuideView from '@/components/docs/GuideView';
import { GUIDE_CHECKED_ON } from '@/content/guide/organization';
import { platformGuide, platformIssues } from '@/content/guide/platform';

export const metadata = { title: 'Xhaira Platform Guide' };

export default function PlatformGuidePage() {
  return (
    <GuideView title="Xhaira Platform Guide" intro="For Xhenvolt platform administrators only. Organizations cannot see this page."
      checkedOn={GUIDE_CHECKED_ON} guide={platformGuide} issues={platformIssues} />
  );
}
