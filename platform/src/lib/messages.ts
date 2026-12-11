// Participant communication templates (Messenger copy-and-paste and email).
// Facebook Messenger is the preferred channel; email is sent automatically when an address exists.
import { numberWord } from './config.ts';

export type MessageKind =
  | 'received'
  | 'guardian_verify'
  | 'approved'
  | 'rejected'
  | 'correction'
  | 'video_unavailable'
  | 'finalist';

export type Audience = 'artist' | 'guardian';

export interface MessageContext {
  eventName: string;
  eventDateLine: string;       // "Friday, January 29, 2027, 6:00 PM PHT"
  venue: string;
  regNumber: string;
  stageName: string;
  firstName: string;
  statusUrl: string;
  voteUrl: string;
  votingOpensLine: string;
  votingClosesLine: string;
  correctionDeadlineLine: string;
  message: string;             // admin's note (reason / correction request)
  guardianName: string;
  minorName: string;
  messengerUrl: string;
  facebookPageUrl: string;
  finalistCount: number;
}

export interface RenderedMessage {
  subject: string;
  body: string;
}

const SIGN = '\n\nGod bless,\nLight The Mic ministry team';

function contactLine(c: MessageContext): string {
  const parts: string[] = [];
  if (c.messengerUrl) parts.push(`Message us on Messenger: ${c.messengerUrl}`);
  if (c.facebookPageUrl) parts.push(`Follow Light The Mic on Facebook: ${c.facebookPageUrl}`);
  return parts.length ? `\n\n${parts.join('\n')}` : '';
}

export const KIND_LABELS: Record<MessageKind, string> = {
  received: 'Application received',
  guardian_verify: 'Guardian consent check',
  approved: 'Approved',
  rejected: 'Not approved',
  correction: 'Correction requested',
  video_unavailable: 'Video unavailable',
  finalist: 'Finalist announcement',
};

export function renderMessage(kind: MessageKind, audience: Audience, c: MessageContext): RenderedMessage {
  const g = audience === 'guardian';
  const hi = g ? `Hi ${c.guardianName || 'there'}!` : `Hi ${c.firstName}!`;
  const about = g ? `${c.minorName}'s application (${c.stageName}, registration ${c.regNumber})` : `your application (${c.stageName}, registration ${c.regNumber})`;

  switch (kind) {
    case 'received':
      return {
        subject: `${c.eventName}: application ${c.regNumber} received`,
        body:
          `${hi} 🎤 Thank you for registering for the ${c.eventName} artist competition.\n\n` +
          `${g ? `We received ${about}.` : `Your registration number is ${c.regNumber} (${c.stageName}).`}\n\n` +
          `A member of our ministry team will personally review the application and performance video. ` +
          `You can check the status at any time with this private link (please don't share it):\n${c.statusUrl}` +
          contactLine(c) +
          SIGN,
      };
    case 'guardian_verify':
      return {
        subject: `${c.eventName}: parent/guardian consent for ${c.minorName}`,
        body:
          `Hi ${c.guardianName || 'there'}! This is the Light The Mic ministry team.\n\n` +
          `${c.minorName} registered for the ${c.eventName} Christian artist competition (registration ${c.regNumber}, artist name "${c.stageName}") ` +
          `and listed you as parent/guardian.\n\n` +
          `Because ${c.minorName} is under 18, we need your consent before the application can be approved. ` +
          `Approved artists have their name, photo and performance video published on our voting website, and may be invited to perform live on ` +
          `${c.eventDateLine} at ${c.venue}.\n\n` +
          `Could you please reply to confirm that you give consent? We'll include you in all communication about the competition.` +
          SIGN,
      };
    case 'approved':
      return {
        subject: `${c.eventName}: ${c.stageName} is approved! 🎉`,
        body:
          `${hi} Great news: ${about} has been approved! 🎉\n\n` +
          `${g ? 'Their' : 'Your'} personal voting page is ready to share:\n${c.voteUrl}\n\n` +
          `On that page you can download ${g ? 'their' : 'your'} QR code and promotional poster, and share to Facebook and Messenger. ` +
          `Public voting runs from ${c.votingOpensLine} to ${c.votingClosesLine}. Each verified voter can vote once per day, so invite friends, family and your church to vote every day.\n\n` +
          `All official votes are counted on our website only.` +
          contactLine(c) +
          SIGN,
      };
    case 'rejected':
      return {
        subject: `${c.eventName}: update on application ${c.regNumber}`,
        body:
          `${hi} Thank you so much for sharing ${g ? `${c.minorName}'s` : 'your'} gift with us and for applying to the ${c.eventName} artist competition.\n\n` +
          `After prayerful review, we are not able to approve ${about} for this competition.` +
          (c.message ? `\n\nReason: ${c.message}` : '') +
          `\n\nPlease keep using the gifts God has given ${g ? 'them' : 'you'}. We would love to see ${g ? 'them' : 'you'} at the event on ${c.eventDateLine}.` +
          contactLine(c) +
          SIGN,
      };
    case 'correction':
      return {
        subject: `${c.eventName}: action needed on application ${c.regNumber}`,
        body:
          `${hi} Thank you for ${g ? `${c.minorName}'s` : 'your'} application to the ${c.eventName} artist competition.\n\n` +
          `Before we can approve ${about}, we need a small correction:\n${c.message || '(see your status page)'}\n\n` +
          `Please update the application here before ${c.correctionDeadlineLine}:\n${c.statusUrl}` +
          contactLine(c) +
          SIGN,
      };
    case 'video_unavailable':
      return {
        subject: `${c.eventName}: please send a new video link for ${c.stageName}`,
        body:
          `${hi} We tried to watch the performance video for ${about}, but it is not available right now. ` +
          `It may be private, deleted, or not allowed to be embedded.` +
          (c.message ? `\n\nDetails: ${c.message}` : '') +
          `\n\nPlease make sure the video is Public (Facebook) or Public/Unlisted (YouTube), then send a replacement link here:\n${c.statusUrl}` +
          contactLine(c) +
          SIGN,
      };
    case 'finalist':
      return {
        subject: `${c.eventName}: ${c.stageName} is a FINALIST! 🏆`,
        body:
          `${hi} Congratulations! ${g ? `${c.minorName} (${c.stageName}) has` : `${c.stageName} has`} been selected as ${c.finalistCount === 1 ? 'the finalist' : `one of the ${numberWord(c.finalistCount)} finalists`} of the ${c.eventName} artist competition! 🏆\n\n` +
          `The live competition is on ${c.eventDateLine} at ${c.venue}. Our team will contact ${g ? 'you both' : 'you'} on Messenger with rehearsal details, ` +
          `performance requirements and next steps.${g ? ' A parent/guardian must accompany the finalist.' : ''}\n\n` +
          `Please reply to confirm ${g ? 'that they can' : 'you can'} perform.` +
          contactLine(c) +
          SIGN,
      };
  }
}

/** The copyable introduction an artist sends to the Light The Mic Facebook page. */
export function introMessage(eventName: string, regNumber: string, stageName: string): string {
  return `Hi Light The Mic! I registered for the ${eventName} artist competition. My registration number is ${regNumber} (artist name: ${stageName}).`;
}
