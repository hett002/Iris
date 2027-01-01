import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactElement } from 'react'
import { createWorker, PSM } from 'tesseract.js'
import corePath from 'tesseract.js-core/tesseract-core-simd-lstm.wasm.js?url'
import workerPath from 'tesseract.js/dist/worker.min.js?url'
import {
  Activity as ActivityIcon,
  ArrowDownToLine,
  ArrowUpFromLine,
  BadgeCheck,
  BarChart3,
  Check,
  CheckCheck,
  CircleHelp,
  Clipboard,
  ContactRound,
  Download,
  FileImage,
  FileJson,
  Gamepad2,
  Globe2,
  ImagePlus,
  Link2,
  LoaderCircle,
  MessageCircle,
  Moon,
  MoreHorizontal,
  PartyPopper,
  Pencil,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Smartphone,
  Sun,
  Trash2,
  Upload,
  Users,
  UserPlus,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { extractPhoneCandidates, validatePhone } from './phone'
import { clearWorkspace, loadWorkspace, saveWorkspace } from './storage'
import {
  EMPTY_WORKSPACE,
  type Activity,
  type Batch,
  type Contact,
  type CountryMode,
  type Detection,
  type MemberStatus,
  type Membership,
  type WhatsAppGroup,
  type Workspace,
} from './types'
import './App.css'

type Page = 'Overview' | 'Extract' | 'Contacts' | 'Groups' | 'Invitations' | 'Tracker' | 'Settings'
type UploadItem = { id: string; file: File; status: string }
type MiniGame = 'snake' | 'dino'
type GamePoint = { x: number; y: number }
type GameDirection = GamePoint

const INITIAL_SNAKE: GamePoint[] = [{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 3, y: 5 }]
const INITIAL_DIRECTION: GameDirection = { x: 1, y: 0 }

function randomSnakeFood(snake: GamePoint[]): GamePoint {
  const openCells = Array.from({ length: 144 }, (_, index) => ({ x: index % 12, y: Math.floor(index / 12) }))
    .filter((point) => !snake.some((part) => part.x === point.x && part.y === point.y))
  return openCells[Math.floor(Math.random() * openCells.length)] ?? { x: 0, y: 0 }
}

const navigation: { name: Page; icon: typeof BarChart3 }[] = [
  { name: 'Overview', icon: BarChart3 },
  { name: 'Extract', icon: ImagePlus },
  { name: 'Contacts', icon: ContactRound },
  { name: 'Groups', icon: Users },
  { name: 'Invitations', icon: MessageCircle },
  { name: 'Tracker', icon: ActivityIcon },
  { name: 'Settings', icon: Settings },
]

const statusLabels: Record<MemberStatus, string> = {
  'not-invited': 'Not invited',
  invited: 'Invited',
  joined: 'Joined',
  pending: 'Pending',
  declined: 'Declined',
}

const statusOptions: MemberStatus[] = ['not-invited', 'invited', 'joined', 'pending', 'declined']
const scanMessages = [
  'Detective mode activated.',
  'Scanning the screenshot jungle...',
  'Finding numbers hiding in pixels.',
  'Duplicates caught red-handed.',
  'Almost done. Screenshots need processing time too.',
]

const makeId = () => crypto.randomUUID()
const today = () => new Date().toISOString()

async function prepareImage(file: File) {
  const image = new Image()
  const objectUrl = URL.createObjectURL(file)
  try {
    image.src = objectUrl
    await image.decode()
    const scale = Math.min(1, 2600 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Your browser could not prepare this image for OCR.')
    context.filter = 'grayscale(1) contrast(1.2)'
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    return await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob)
        else reject(new Error('Your browser could not prepare this image for OCR.'))
      }, 'image/png')
    })
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

function downloadFile(name: string, content: BlobPart, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = name
  anchor.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function escapeCsv(value: string) {
  return `"${value.replaceAll('"', '""')}"`
}

function downloadContacts(contacts: Contact[], format: 'csv' | 'vcf') {
  if (!contacts.length) return
  if (format === 'csv') {
    const columns = ['Name', 'Given Name', 'Phone 1 - Type', 'Phone 1 - Value', 'Organization 1 - Name']
    const lines = [
      columns.map(escapeCsv).join(','),
      ...contacts.map((contact) =>
        [contact.displayName, contact.displayName, 'Mobile', contact.phone, 'Entry Manager']
          .map(escapeCsv)
          .join(','),
      ),
    ]
    downloadFile('entry-manager-contacts.csv', `\uFEFF${lines.join('\r\n')}`, 'text/csv;charset=utf-8')
    return
  }
  const escapeVcard = (value: string) => value.replaceAll('\\', '\\\\').replaceAll('\r', '\\n').replaceAll('\n', '\\n').replaceAll(',', '\\,').replaceAll(';', '\\;')
  const cards = contacts.map((contact) => [
    'BEGIN:VCARD',
    'VERSION:3.0',
    `FN:${escapeVcard(contact.displayName)}`,
    `N:${escapeVcard(contact.displayName)};;;;`,
    `TEL;TYPE=CELL:${contact.phone}`,
    'END:VCARD',
  ].join('\r\n'))
  downloadFile('entry-manager-contacts.vcf', `${cards.join('\r\n')}\r\n`, 'text/vcard;charset=utf-8')
}

function makeActivity(message: string): Activity {
  return { id: makeId(), message, createdAt: today() }
}

function isWorkspace(value: unknown): value is Workspace {
  if (!value || typeof value !== 'object') return false
  const candidate = value as Partial<Workspace>
  const validShape =
    Number.isInteger(candidate.nextEntryNumber) &&
    (candidate.nextEntryNumber ?? 0) > 0 &&
    (candidate.countryMode === 'ask' || candidate.countryMode === 'india' || candidate.countryMode === 'international') &&
    Array.isArray(candidate.contacts) &&
    Array.isArray(candidate.batches) &&
    Array.isArray(candidate.detections) &&
    Array.isArray(candidate.groups) &&
    Array.isArray(candidate.memberships) &&
    Array.isArray(candidate.activity)
  if (!validShape) return false
  const contacts = candidate.contacts as Contact[]
  return (
    contacts.every((contact) =>
      typeof contact.id === 'string' &&
      Number.isInteger(contact.entryNumber) &&
      contact.entryNumber > 0 &&
      typeof contact.phone === 'string' &&
      typeof contact.displayName === 'string' &&
      typeof contact.batchId === 'string',
    ) &&
    new Set(contacts.map((contact) => contact.id)).size === contacts.length &&
    new Set(contacts.map((contact) => contact.entryNumber)).size === contacts.length &&
    new Set(contacts.map((contact) => contact.phone)).size === contacts.length
  )
}

function App() {
  const [workspace, setWorkspace] = useState<Workspace>(EMPTY_WORKSPACE)
  const workspaceRef = useRef(workspace)
  const inputRef = useRef<HTMLInputElement>(null)
  const restoreInputRef = useRef<HTMLInputElement>(null)
  const [page, setPage] = useState<Page>('Overview')
  const [uploadItems, setUploadItems] = useState<UploadItem[]>([])
  const [reviewBatchId, setReviewBatchId] = useState('')
  const [batchName, setBatchName] = useState('')
  const [isProcessing, setIsProcessing] = useState(false)
  const [progress, setProgress] = useState(0)
  const [scanMessage, setScanMessage] = useState(scanMessages[0])
  const [error, setError] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('entry-manager-theme') === 'dark' ? 'dark' : 'light',
  )
  const [soundEnabled, setSoundEnabled] = useState(false)
  const [search, setSearch] = useState('')
  const [batchFilter, setBatchFilter] = useState('all')
  const [countryFilter, setCountryFilter] = useState('all')
  const [groupFilter, setGroupFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState<MemberStatus | 'all'>('all')
  const [selectedContactIds, setSelectedContactIds] = useState<string[]>([])
  const [groupName, setGroupName] = useState('')
  const [groupLink, setGroupLink] = useState('')
  const [editingGroupId, setEditingGroupId] = useState('')
  const [inviteGroupId, setInviteGroupId] = useState('')
  const [invitationText, setInvitationText] = useState('Hello! We are inviting you to join our WhatsApp community. Join using this link: {link}')
  const [miniGame, setMiniGame] = useState<MiniGame | null>(null)
  const [gameScore, setGameScore] = useState(0)
  const [snake, setSnake] = useState<GamePoint[]>(INITIAL_SNAKE)
  const snakeRef = useRef<GamePoint[]>(INITIAL_SNAKE)
  const [snakeFood, setSnakeFood] = useState<GamePoint>({ x: 8, y: 5 })
  const snakeFoodRef = useRef<GamePoint>({ x: 8, y: 5 })
  const snakeDirectionRef = useRef<GameDirection>(INITIAL_DIRECTION)
  const [dinoJumping, setDinoJumping] = useState(false)
  const dinoJumpingRef = useRef(false)
  const dinoJumpTimeoutRef = useRef<number | null>(null)
  const [dinoObstacle, setDinoObstacle] = useState(100)
  const dinoObstacleRef = useRef(100)
  const gamePointerStartRef = useRef<GamePoint | null>(null)
  const [hasGameStarted, setHasGameStarted] = useState(false)
  const [gameOver, setGameOver] = useState(false)

  const playBeep = useCallback(() => {
    if (!soundEnabled) return
    const AudioContextClass = window.AudioContext
    if (!AudioContextClass) return
    const context = new AudioContextClass()
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.frequency.value = 520
    gain.gain.value = 0.035
    oscillator.connect(gain)
    gain.connect(context.destination)
    oscillator.start()
    oscillator.stop(context.currentTime + 0.06)
    oscillator.onended = () => void context.close()
  }, [soundEnabled])

  const changeSnakeDirection = useCallback((direction: GameDirection) => {
    const current = snakeDirectionRef.current
    let nextDirection = direction
    if (gameOver) {
      snakeRef.current = INITIAL_SNAKE
      setSnake(INITIAL_SNAKE)
      const nextFood = randomSnakeFood(INITIAL_SNAKE)
      snakeFoodRef.current = nextFood
      setSnakeFood(nextFood)
      setGameScore(0)
      setGameOver(false)
      if (direction.x === -INITIAL_DIRECTION.x && direction.y === -INITIAL_DIRECTION.y) {
        nextDirection = INITIAL_DIRECTION
      }
    } else if (direction.x === -current.x && direction.y === -current.y) {
      return
    }
    snakeDirectionRef.current = nextDirection
    setHasGameStarted(true)
    playBeep()
  }, [gameOver, playBeep, setGameOver, setGameScore, setHasGameStarted, setSnake, setSnakeFood])

  const jumpDino = useCallback(() => {
    if (gameOver) {
      setGameOver(false)
      setGameScore(0)
      dinoObstacleRef.current = 100
      setDinoObstacle(100)
    }
    setHasGameStarted(true)
    dinoJumpingRef.current = true
    setDinoJumping(true)
    playBeep()
    if (dinoJumpTimeoutRef.current !== null) window.clearTimeout(dinoJumpTimeoutRef.current)
    dinoJumpTimeoutRef.current = window.setTimeout(() => {
      dinoJumpingRef.current = false
      setDinoJumping(false)
      dinoJumpTimeoutRef.current = null
    }, 700)
  }, [gameOver, playBeep, setDinoJumping, setDinoObstacle, setGameOver, setGameScore, setHasGameStarted])

  const updateWorkspace = async (change: (current: Workspace) => Workspace) => {
    const next = change(workspaceRef.current)
    workspaceRef.current = next
    setWorkspace(next)
    try {
      await saveWorkspace(next)
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not save your local data.')
    }
  }

  useEffect(() => {
    let active = true
    loadWorkspace()
      .then((saved) => {
        if (!active) return
        workspaceRef.current = saved
        setWorkspace(saved)
        setLoaded(true)
      })
      .catch((cause: unknown) => {
        if (!active) return
        setError(cause instanceof Error ? cause.message : 'Could not load saved data.')
        setLoaded(true)
      })
    return () => { active = false }
  }, [])

  useEffect(() => {
    document.documentElement.dataset.theme = theme
    localStorage.setItem('entry-manager-theme', theme)
  }, [theme])

  useEffect(() => {
    if (!isProcessing) return
    let index = 0
    const timer = window.setInterval(() => {
      index = (index + 1) % scanMessages.length
      setScanMessage(scanMessages[index])
    }, 1700)
    return () => window.clearInterval(timer)
  }, [isProcessing])

  useEffect(() => {
    if (!miniGame || !hasGameStarted || miniGame !== 'snake') return
    const timer = window.setInterval(() => {
      const current = snakeRef.current
      const direction = snakeDirectionRef.current
      const head = { x: current[0].x + direction.x, y: current[0].y + direction.y }
      const ateFood = head.x === snakeFoodRef.current.x && head.y === snakeFoodRef.current.y
      const bodyToCheck = ateFood ? current : current.slice(0, -1)
      if (
        head.x < 0 || head.x >= 12 || head.y < 0 || head.y >= 12 ||
        bodyToCheck.some((part) => part.x === head.x && part.y === head.y)
      ) {
        setHasGameStarted(false)
        setGameOver(true)
        return
      }

      const next = [head, ...current]
      if (ateFood) {
        setGameScore((score) => score + 1)
        const nextFood = randomSnakeFood(next)
        snakeFoodRef.current = nextFood
        setSnakeFood(nextFood)
      } else {
        next.pop()
      }
      snakeRef.current = next
      setSnake(next)
    }, 220)
    return () => window.clearInterval(timer)
  }, [miniGame, hasGameStarted])

  useEffect(() => {
    if (!miniGame || !hasGameStarted || miniGame !== 'dino') return
    const timer = window.setInterval(() => {
      const next = dinoObstacleRef.current - 1.7
      if (next <= 24 && next >= 18 && !dinoJumpingRef.current) {
        setHasGameStarted(false)
        setGameOver(true)
        return
      }
      if (next < -12) {
        const nextObstacle = 100 + Math.random() * 18
        dinoObstacleRef.current = nextObstacle
        setDinoObstacle(nextObstacle)
        setGameScore((score) => score + 1)
        return
      }
      dinoObstacleRef.current = next
      setDinoObstacle(next)
    }, 45)
    return () => window.clearInterval(timer)
  }, [miniGame, hasGameStarted])

  useEffect(() => {
    if (!miniGame) return
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMiniGame(null)
        return
      }
      if (miniGame === 'snake') {
        const directions: Record<string, { x: number; y: number }> = {
          ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
          ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
        }
        const next = directions[event.key]
        if (next) {
          event.preventDefault()
          changeSnakeDirection(next)
        }
      } else if ([' ', 'ArrowUp', 'w', 'W'].includes(event.key)) {
        if (event.repeat) return
        event.preventDefault()
        jumpDino()
      }
    }
    window.addEventListener('keydown', handleKey)
    return () => window.removeEventListener('keydown', handleKey)
  }, [miniGame, changeSnakeDirection, jumpDino])

  const changeCountryMode = (mode: CountryMode) => {
    void updateWorkspace((current) => {
      const seenNumbers = new Set(current.contacts.map((contact) => contact.phone))
      const detections = current.detections.map((detection) => {
        if (detection.status === 'imported') return detection
        const validation = validatePhone(detection.raw, mode)
        const duplicate = validation.valid && seenNumbers.has(validation.phone)
        if (validation.valid && !duplicate) seenNumbers.add(validation.phone)
        return {
          ...detection,
          phone: validation.phone,
          country: validation.country,
          status: duplicate ? 'duplicate' as const : validation.valid ? 'valid' as const : 'invalid' as const,
          reason: duplicate ? 'This number already exists in this contact list or upload.' : validation.reason,
        }
      })
      return { ...current, countryMode: mode, detections }
    })
  }

  const addFiles = (incoming: FileList | File[]) => {
    const valid = Array.from(incoming).filter((file) => ['image/jpeg', 'image/png', 'image/webp'].includes(file.type))
    if (valid.length !== incoming.length) setError('Use JPG, PNG, or WebP images. Other file types were skipped.')
    else setError('')
    setUploadItems((current) => {
      const currentKeys = new Set(current.map(({ file }) => `${file.name}-${file.size}`))
      return [...current, ...valid
        .filter((file) => !currentKeys.has(`${file.name}-${file.size}`))
        .map((file) => ({ id: makeId(), file, status: 'Ready to scan' }))]
    })
  }

  const removeUpload = (id: string) => setUploadItems((current) => current.filter((item) => item.id !== id))

  const extractNumbers = async () => {
    const workingFiles = uploadItems.filter((item) => item.status === 'Ready to scan' || item.status === 'Ready to retry')
    if (!workingFiles.length || isProcessing) return
    setError('')
    setIsProcessing(true)
    setProgress(0)
    const currentBatch: Batch = {
      id: makeId(),
      name: batchName.trim() || `Batch ${new Date().toLocaleDateString()}`,
      createdAt: today(),
      screenshotCount: workingFiles.length,
      detectedCount: 0,
    }
    let worker: Awaited<ReturnType<typeof createWorker>> | undefined
    const detections: Detection[] = []
    let processedCount = 0
    let currentFileIndex = 0
    const failedScreenshots: string[] = []

    try {
      const workingIds = new Set(workingFiles.map((item) => item.id))
      setUploadItems((current) => current.map((item) => workingIds.has(item.id) ? { ...item, status: 'Preparing local OCR…' } : item))
      const langPath = `${import.meta.env.BASE_URL}ocr`
      let modelResponse: Response
      try {
        modelResponse = await fetch(`${langPath}/eng.traineddata.gz`, {
          method: 'HEAD',
          signal: AbortSignal.timeout(7000),
        })
      } catch {
        throw new Error('The bundled English OCR model could not be reached. Reload the app and try again; your screenshots remain on this device.')
      }
      if (!modelResponse.ok) {
        throw new Error('The bundled English OCR model is unavailable. Reload the app and try again.')
      }
      worker = await createWorker('eng', 1, {
        corePath,
        workerPath,
        langPath,
        logger: (message) => {
          if (message.status === 'recognizing text') {
            setProgress(Math.round(((currentFileIndex + message.progress) / workingFiles.length) * 100))
          }
        },
      })
      await worker.setParameters({
        tessedit_pageseg_mode: PSM.SPARSE_TEXT,
        preserve_interword_spaces: '1',
      })

      for (let index = 0; index < workingFiles.length; index += 1) {
        currentFileIndex = index
        const item = workingFiles[index]
        setUploadItems((current) => current.map((upload) => upload.id === item.id ? { ...upload, status: 'Scanning...' } : upload))
        try {
          const image = await prepareImage(item.file)
          const result = await worker.recognize(image, {}, { blocks: true })
          const lines: { text: string; confidence: number }[] = []
          for (const block of result.data.blocks ?? []) {
            for (const paragraph of block.paragraphs) {
              for (const line of paragraph.lines) {
                const confidence = line.words.length
                  ? line.words.reduce((sum, word) => sum + word.confidence, 0) / line.words.length
                  : line.confidence
                lines.push({ text: line.text, confidence })
              }
            }
          }

          const fileCandidates = new Set<string>()
          for (const line of lines) {
            for (const raw of extractPhoneCandidates(line.text)) {
              const validation = validatePhone(raw, workspaceRef.current.countryMode)
              const key = validation.phone.replace(/\D/g, '')
              if (!key) continue
              const duplicate = validation.valid && (
                fileCandidates.has(key) ||
                workspaceRef.current.contacts.some((contact) => contact.phone === validation.phone) ||
                detections.some((candidate) => candidate.phone === validation.phone && candidate.status !== 'invalid')
              )
              fileCandidates.add(key)
              detections.push({
                id: makeId(),
                batchId: currentBatch.id,
                screenshotName: item.file.name,
                raw,
                phone: validation.phone,
                country: validation.country,
                status: duplicate ? 'duplicate' : validation.valid ? 'valid' : 'invalid',
                reason: duplicate ? 'This number already exists in this contact list or upload.' : validation.reason,
                confidence: Math.round(line.confidence),
              })
            }
          }
          processedCount += 1
          setUploadItems((current) => current.map((upload) => upload.id === item.id ? { ...upload, status: `${fileCandidates.size} number${fileCandidates.size === 1 ? '' : 's'} found` } : upload))
        } catch (cause) {
          const reason = cause instanceof Error ? cause.message : 'Unexpected image processing error.'
          failedScreenshots.push(`${item.file.name}: ${reason}`)
          setUploadItems((current) => current.map((upload) => upload.id === item.id ? { ...upload, status: 'Scan failed — retry available' } : upload))
        }
        setProgress(Math.round(((index + 1) / workingFiles.length) * 100))
      }
      if (!processedCount) throw new Error(failedScreenshots.join(' · ') || 'No screenshot could be processed.')
      currentBatch.screenshotCount = processedCount
      currentBatch.detectedCount = detections.length
      await updateWorkspace((current) => ({
        ...current,
        batches: [currentBatch, ...current.batches],
        detections: [...detections, ...current.detections],
        processedScreenshots: current.processedScreenshots + processedCount,
        activity: [makeActivity(`Scanned ${processedCount} screenshot${processedCount === 1 ? '' : 's'} in ${currentBatch.name}${failedScreenshots.length ? `; ${failedScreenshots.length} failed` : ''}.`), ...current.activity],
      }))
      setBatchName('')
      setReviewBatchId(currentBatch.id)
      setPage('Extract')
      if (failedScreenshots.length) setError(`Some screenshots were not processed: ${failedScreenshots.join(' · ')}`)
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause)
      setError(message && message !== '[object Object]'
        ? `OCR could not load or read the image: ${message}`
        : 'OCR could not start. Check your connection for the first-time English model download, then try again.')
      setUploadItems((current) => current.map((item) =>
        workingFiles.some((file) => file.id === item.id) && (item.status === 'Preparing local OCR…' || item.status === 'Scanning...')
          ? { ...item, status: 'Ready to retry' }
          : item,
      ))
      if (processedCount) {
        currentBatch.screenshotCount = processedCount
        currentBatch.detectedCount = detections.length
        await updateWorkspace((current) => ({
          ...current,
          batches: [currentBatch, ...current.batches],
          detections: [...detections, ...current.detections],
          processedScreenshots: current.processedScreenshots + processedCount,
          activity: [makeActivity(`Partially scanned ${processedCount} screenshot${processedCount === 1 ? '' : 's'} in ${currentBatch.name}.`), ...current.activity],
        }))
      }
    } finally {
      try {
        if (worker) await worker.terminate()
      } catch (cause) {
        setError(cause instanceof Error ? `OCR worker cleanup failed: ${cause.message}` : 'OCR worker cleanup failed.')
      } finally {
        setIsProcessing(false)
      }
    }
  }

  const editDetection = async (detection: Detection, raw: string) => {
    const validation = validatePhone(raw, workspaceRef.current.countryMode)
    await updateWorkspace((current) => {
      const duplicate = validation.valid &&
        (current.contacts.some((contact) => contact.phone === validation.phone) ||
          current.detections.some((other) => other.id !== detection.id && other.status !== 'invalid' && other.phone === validation.phone))
      return {
        ...current,
        detections: current.detections.map((item) => item.id === detection.id ? {
          ...item,
          raw,
          phone: validation.phone,
          country: validation.country,
          status: duplicate ? 'duplicate' : validation.valid ? 'valid' : 'invalid',
          reason: duplicate ? 'This number already exists in the list.' : validation.reason,
        } : item),
      }
    })
  }

  const importDetections = async () => {
    const batch = workspaceRef.current.batches.find((item) => item.id === reviewBatchId) ?? workspaceRef.current.batches[0]
    if (!batch) return
    await updateWorkspace((current) => {
      const batchDetections = current.detections.filter((detection) => detection.batchId === batch.id)
      const contacts = [...current.contacts]
      const importedIds = new Set<string>()
      let nextEntryNumber = current.nextEntryNumber
      for (const detection of batchDetections) {
        if (detection.status !== 'valid' || contacts.some((contact) => contact.phone === detection.phone)) continue
        const contact: Contact = {
          id: makeId(),
          entryNumber: nextEntryNumber++,
          phone: detection.phone,
          displayName: `Entry ${nextEntryNumber - 1}`,
          country: detection.country,
          batchId: detection.batchId,
          createdAt: today(),
          updatedAt: today(),
          manuallyEdited: detection.raw.replace(/\D/g, '') !== detection.phone.replace(/\D/g, ''),
        }
        contacts.push(contact)
        importedIds.add(detection.id)
      }
      return {
        ...current,
        contacts,
        nextEntryNumber,
        detections: current.detections.map((detection) =>
          importedIds.has(detection.id) ? { ...detection, status: 'imported', contactId: contacts.find((contact) => contact.phone === detection.phone)?.id } : detection,
        ),
        activity: [makeActivity(`Imported ${importedIds.size} new contact${importedIds.size === 1 ? '' : 's'} from ${batch.name}.`), ...current.activity],
      }
    })
    setPage('Contacts')
  }

  const editContact = async (contact: Contact, change: Partial<Pick<Contact, 'phone' | 'displayName'>>) => {
    if (change.displayName !== undefined && !change.displayName.trim()) {
      setError('Contact name cannot be empty.')
      return
    }
    const phone = change.phone?.trim() ?? contact.phone
    const valid = validatePhone(phone, workspaceRef.current.countryMode)
    if (!valid.valid && change.phone) {
      setError(valid.reason)
      return
    }
    if (change.phone && workspaceRef.current.contacts.some((other) => other.id !== contact.id && other.phone === valid.phone)) {
      setError('That phone number already belongs to another contact.')
      return
    }
    await updateWorkspace((current) => ({
      ...current,
      contacts: current.contacts.map((item) => item.id === contact.id ? {
        ...item,
        ...change,
        displayName: change.displayName?.trim() ?? item.displayName,
        phone: change.phone ? valid.phone : item.phone,
        country: change.phone ? valid.country : item.country,
        updatedAt: today(),
        manuallyEdited: change.phone ? true : item.manuallyEdited,
      } : item),
      activity: [makeActivity(`Updated Entry ${contact.entryNumber}.`), ...current.activity],
    }))
  }

  const deleteSelectedContacts = async () => {
    if (!selectedContactIds.length || !window.confirm(`Delete ${selectedContactIds.length} selected contact(s)? Entry numbers will not be reused.`)) return
    await updateWorkspace((current) => ({
      ...current,
      contacts: current.contacts.filter((contact) => !selectedContactIds.includes(contact.id)),
      memberships: current.memberships.filter((membership) => !selectedContactIds.includes(membership.contactId)),
      activity: [makeActivity(`Deleted ${selectedContactIds.length} contact(s). Entry numbers remain reserved.`), ...current.activity],
    }))
    setSelectedContactIds([])
  }

  const saveGroup = async () => {
    const name = groupName.trim()
    const link = groupLink.trim()
    if (!name) return setError('Enter a group name.')
    if (link && !/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9/?=_-]+$/.test(link)) {
      return setError('Use a valid WhatsApp invite link beginning with https://chat.whatsapp.com/.')
    }
    await updateWorkspace((current) => {
      const existing = current.groups.find((group) => group.id === editingGroupId)
      const group: WhatsAppGroup = {
        id: existing?.id ?? makeId(),
        name,
        inviteLink: link,
        createdAt: existing?.createdAt ?? today(),
        updatedAt: today(),
      }
      return {
        ...current,
        groups: existing
          ? current.groups.map((item) => item.id === existing.id ? group : item)
          : [group, ...current.groups],
        activity: [makeActivity(`${existing ? 'Updated' : 'Created'} group ${name}.`), ...current.activity],
      }
    })
    setGroupName('')
    setGroupLink('')
    setEditingGroupId('')
  }

  const deleteGroup = async (group: WhatsAppGroup) => {
    if (!window.confirm(`Delete “${group.name}” and its group tracking records? Contacts will remain.`)) return
    await updateWorkspace((current) => ({
      ...current,
      groups: current.groups.filter((item) => item.id !== group.id),
      memberships: current.memberships.filter((membership) => membership.groupId !== group.id),
      activity: [makeActivity(`Deleted group ${group.name}.`), ...current.activity],
    }))
  }

  const assignSelected = async (groupId: string) => {
    if (!selectedContactIds.length || !groupId) return
    await updateWorkspace((current) => {
      const memberships = [...current.memberships]
      for (const contactId of selectedContactIds) {
        if (!memberships.some((membership) => membership.contactId === contactId && membership.groupId === groupId)) {
          memberships.push({ id: makeId(), contactId, groupId, status: 'not-invited', updatedAt: today() })
        }
      }
      return {
        ...current,
        memberships,
        activity: [makeActivity(`Assigned ${selectedContactIds.length} selected contact(s) to ${current.groups.find((group) => group.id === groupId)?.name ?? 'group'}.`), ...current.activity],
      }
    })
    setSelectedContactIds([])
  }

  const updateMembershipStatus = async (membership: Membership, status: MemberStatus) => {
    await updateWorkspace((current) => ({
      ...current,
      memberships: current.memberships.map((item) => item.id === membership.id ? {
        ...item,
        status,
        invitationDate: status === 'invited' ? today() : item.invitationDate,
        joinedDate: status === 'joined' ? today() : item.joinedDate,
        updatedAt: today(),
      } : item),
      activity: [makeActivity(`${current.contacts.find((contact) => contact.id === membership.contactId)?.displayName ?? 'Contact'} marked ${statusLabels[status].toLowerCase()}.`), ...current.activity],
    }))
  }

  const updateSelectedStatus = async (status: MemberStatus) => {
    const targets = workspace.memberships.filter((membership) =>
      selectedContactIds.includes(membership.contactId) && (groupFilter === 'all' || membership.groupId === groupFilter),
    )
    if (!targets.length) return
    await updateWorkspace((current) => ({
      ...current,
      memberships: current.memberships.map((item) => targets.some((target) => target.id === item.id)
        ? { ...item, status, invitationDate: status === 'invited' ? today() : item.invitationDate, joinedDate: status === 'joined' ? today() : item.joinedDate, updatedAt: today() }
        : item),
      activity: [makeActivity(`Updated status for ${targets.length} member record(s) to ${statusLabels[status]}.`), ...current.activity],
    }))
    setSelectedContactIds([])
  }

  const copyText = async (text: string, success: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setError('')
      await updateWorkspace((current) => ({ ...current, activity: [makeActivity(success), ...current.activity] }))
    } catch {
      setError('Clipboard access was denied by your browser.')
    }
  }

  const inviteSelected = async () => {
    const group = workspace.groups.find((item) => item.id === inviteGroupId)
    if (!group || !selectedContactIds.length) return
    if (!group.inviteLink) return setError('Add an invitation link to this group first.')
    await updateWorkspace((current) => {
      const memberships = [...current.memberships]
      for (const contactId of selectedContactIds) {
        const index = memberships.findIndex((item) => item.contactId === contactId && item.groupId === group.id)
        const membership: Membership = index >= 0
          ? { ...memberships[index], status: 'invited', invitationDate: today(), updatedAt: today() }
          : { id: makeId(), contactId, groupId: group.id, status: 'invited', invitationDate: today(), updatedAt: today() }
        if (index >= 0) memberships[index] = membership
        else memberships.push(membership)
      }
      return {
        ...current,
        memberships,
        activity: [makeActivity(`Recorded ${selectedContactIds.length} invitation(s) for ${group.name}.`), ...current.activity],
      }
    })
    setSelectedContactIds([])
  }

  const filteredContacts = workspace.contacts.filter((contact) => {
    const matchSearch = !search ||
      contact.phone.toLowerCase().includes(search.toLowerCase()) ||
      contact.displayName.toLowerCase().includes(search.toLowerCase()) ||
      String(contact.entryNumber).includes(search)
    return matchSearch &&
      (batchFilter === 'all' || contact.batchId === batchFilter) &&
      (countryFilter === 'all' || contact.country === countryFilter)
  })

  const selectedContacts = workspace.contacts.filter((contact) => selectedContactIds.includes(contact.id))
  const selectedMemberships = workspace.memberships.filter((membership) =>
    selectedContactIds.includes(membership.contactId) && (groupFilter === 'all' || membership.groupId === groupFilter),
  )
  const activeBatch = workspace.batches.find((batch) => batch.id === reviewBatchId) ?? workspace.batches[0]
  const activeDetections = activeBatch
    ? workspace.detections.filter((detection) => detection.batchId === activeBatch.id)
    : []
  const validCount = workspace.detections.filter((detection) => detection.status === 'valid').length
  const invalidCount = workspace.detections.filter((detection) => detection.status === 'invalid').length
  const duplicateCount = workspace.detections.filter((detection) => detection.status === 'duplicate').length
  const invitationCount = workspace.memberships.filter((membership) => membership.status === 'invited').length
  const joinedCount = workspace.memberships.filter((membership) => membership.status === 'joined').length
  const pendingCount = workspace.memberships.filter((membership) => membership.status === 'pending').length

  const toggleSelected = (id: string) => setSelectedContactIds((current) =>
    current.includes(id) ? current.filter((item) => item !== id) : [...current, id],
  )
  const toggleAll = (ids: string[]) => setSelectedContactIds((current) =>
    ids.length && ids.every((id) => current.includes(id))
      ? current.filter((id) => !ids.includes(id))
      : [...new Set([...current, ...ids])],
  )

  const exportSelected = (format: 'csv' | 'vcf') => downloadContacts(selectedContactIds.length ? selectedContacts : filteredContacts, format)

  const handleGamePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    gamePointerStartRef.current = { x: event.clientX, y: event.clientY }
    if (event.pointerType === 'touch') event.currentTarget.setPointerCapture(event.pointerId)
  }

  const handleGamePointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
    const start = gamePointerStartRef.current
    gamePointerStartRef.current = null
    if (!start) return
    const deltaX = event.clientX - start.x
    const deltaY = event.clientY - start.y
    if (miniGame === 'snake') {
      if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 18) return
      changeSnakeDirection(Math.abs(deltaX) > Math.abs(deltaY)
        ? { x: deltaX > 0 ? 1 : -1, y: 0 }
        : { x: 0, y: deltaY > 0 ? 1 : -1 })
      return
    }
    if (Math.max(Math.abs(deltaX), Math.abs(deltaY)) < 18 || deltaY < 0) jumpDino()
  }

  const startGame = (game: MiniGame) => {
    setMiniGame(game)
    setGameScore(0)
    snakeRef.current = INITIAL_SNAKE
    setSnake(INITIAL_SNAKE)
    const nextFood = randomSnakeFood(INITIAL_SNAKE)
    snakeFoodRef.current = nextFood
    setSnakeFood(nextFood)
    snakeDirectionRef.current = INITIAL_DIRECTION
    dinoObstacleRef.current = 100
    setDinoObstacle(100)
    dinoJumpingRef.current = false
    setDinoJumping(false)
    if (dinoJumpTimeoutRef.current !== null) window.clearTimeout(dinoJumpTimeoutRef.current)
    dinoJumpTimeoutRef.current = null
    gamePointerStartRef.current = null
    setGameOver(false)
    setHasGameStarted(false)
  }

  useEffect(() => () => {
    if (dinoJumpTimeoutRef.current !== null) window.clearTimeout(dinoJumpTimeoutRef.current)
  }, [])

  const backup = () => downloadFile(
    `entry-manager-backup-${new Date().toISOString().slice(0, 10)}.json`,
    JSON.stringify(workspace, null, 2),
    'application/json',
  )

  const restoreBackup = async (file?: File) => {
    if (!file) return
    try {
      const parsed: unknown = JSON.parse(await file.text())
      if (!isWorkspace(parsed)) throw new Error('This file is not a valid Entry Manager backup.')
      const maxEntry = Math.max(0, ...parsed.contacts.map((contact) => contact.entryNumber))
      const restored = {
        ...parsed,
        nextEntryNumber: Math.max(parsed.nextEntryNumber, workspaceRef.current.nextEntryNumber, maxEntry + 1),
      }
      workspaceRef.current = restored
      setWorkspace(restored)
      await saveWorkspace(restored)
      setError('')
      await updateWorkspace((current) => ({ ...current, activity: [makeActivity('Restored local backup.'), ...current.activity] }))
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not restore that backup.')
    } finally {
      if (restoreInputRef.current) restoreInputRef.current.value = ''
    }
  }

  const clearAll = async () => {
    if (!window.confirm('This permanently deletes all contacts, batches, groups, and tracking from this browser. Download a backup first if you need one. Continue?')) return
    try {
      await clearWorkspace()
      workspaceRef.current = EMPTY_WORKSPACE
      setWorkspace(EMPTY_WORKSPACE)
      setSelectedContactIds([])
      setError('')
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not clear local data.')
    }
  }

  const renderTopBar = () => (
    <header className="topbar">
      <div className="topbar-title">
        <div className="brand-icon"><ContactRound size={20} /></div>
        <div><strong>Entry Manager</strong><span>your community, in one place</span></div>
      </div>
      <div className="topbar-actions">
        <span className="privacy-chip"><ShieldCheck size={14} /> Private on this device</span>
        <button className="icon-btn" onClick={() => setSoundEnabled((value) => !value)} title={soundEnabled ? 'Mute sound' : 'Enable sound'} aria-label="Toggle sound">
          {soundEnabled ? <Volume2 size={17} /> : <VolumeX size={17} />}
        </button>
        <button className="icon-btn" onClick={() => setTheme((value) => value === 'light' ? 'dark' : 'light')} title="Toggle theme" aria-label="Toggle theme">
          {theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}
        </button>
        <button className="avatar" title="Local workspace">EM</button>
      </div>
    </header>
  )

  const renderSideNav = () => (
    <aside className="sidebar">
      <p className="nav-caption">WORKSPACE</p>
      <nav>
        {navigation.map(({ name, icon: Icon }) => (
          <button key={name} className={`nav-item ${page === name ? 'active' : ''}`} onClick={() => { setPage(name); setError('') }}>
            <Icon size={17} />
            <span>{name}</span>
            {name === 'Contacts' && <small>{workspace.contacts.length}</small>}
            {name === 'Groups' && <small>{workspace.groups.length}</small>}
          </button>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className="local-note"><ShieldCheck size={17} /><div><strong>Local-first</strong><span>Your screenshots stay here.</span></div></div>
        <div className="sidebar-version">ENTRY MANAGER 2.0 <span>✦</span></div>
      </div>
    </aside>
  )

  const renderOverview = () => (
    <div className="page-content">
      <div className="welcome-row">
        <div>
          <p className="kicker">YOUR COMMUNITY HQ <span>✦</span></p>
          <h1>Hey, organizer <span className="wave">✌️</span></h1>
          <p className="muted">A little less spreadsheet chaos. A lot more community.</p>
        </div>
        <button className="button primary" onClick={() => setPage('Extract')}><ImagePlus size={16} /> Scan screenshots</button>
      </div>
      <div className="stats-grid">
        {[
          { label: 'Unique contacts', value: workspace.contacts.length, icon: ContactRound, color: 'mint', foot: `Next entry · ${workspace.nextEntryNumber}` },
          { label: 'Screenshots scanned', value: workspace.processedScreenshots, icon: FileImage, color: 'lavender', foot: `${workspace.batches.length} upload batches` },
          { label: 'Valid numbers', value: validCount + workspace.contacts.length, icon: BadgeCheck, color: 'peach', foot: `${invalidCount} need a second look` },
          { label: 'Duplicates caught', value: duplicateCount, icon: CheckCheck, color: 'blue', foot: 'No double entries, nice.' },
          { label: 'WhatsApp groups', value: workspace.groups.length, icon: Users, color: 'pink', foot: 'Invite links saved locally' },
          { label: 'Joined members', value: joinedCount, icon: PartyPopper, color: 'yellow', foot: `${pendingCount} pending · ${invitationCount} invited` },
        ].map(({ label, value, icon: Icon, color, foot }) => (
          <article className="stat-card" key={label}>
            <span className={`stat-icon ${color}`}><Icon size={18} /></span>
            <div className="stat-copy"><span>{label}</span><strong>{value.toLocaleString()}</strong><small>{foot}</small></div>
            <MoreHorizontal className="stat-more" size={17} />
          </article>
        ))}
      </div>
      <div className="overview-lower">
        <section className="card activity-card">
          <div className="section-title"><div><p className="kicker">RECENTLY HAPPENED</p><h2>Activity feed</h2></div><ActivityIcon size={18} /></div>
          {workspace.activity.length ? (
            <div className="activity-list">
              {workspace.activity.slice(0, 7).map((activity) => (
                <div className="activity-item" key={activity.id}><span className="activity-dot" /><div><p>{activity.message}</p><small>{new Date(activity.createdAt).toLocaleString()}</small></div></div>
              ))}
            </div>
          ) : <div className="empty-mini"><span>🪴</span><strong>It’s quiet in here.</strong><p>Scan your first screenshot to kick things off.</p></div>}
        </section>
        <section className="card quick-card">
          <div className="section-title"><div><p className="kicker">QUICK ACTIONS</p><h2>What’s next?</h2></div><PartyPopper size={18} /></div>
          <button className="quick-action" onClick={() => setPage('Extract')}><span className="quick-icon violet"><ImagePlus size={17} /></span><span><b>Extract contacts</b><small>OCR screenshots on your device</small></span><Plus size={16} /></button>
          <button className="quick-action" onClick={() => setPage('Groups')}><span className="quick-icon green"><Users size={17} /></span><span><b>Set up a group</b><small>Save a group name and invite link</small></span><Plus size={16} /></button>
          <button className="quick-action" onClick={() => setPage('Invitations')}><span className="quick-icon orange"><MessageCircle size={17} /></span><span><b>Invite your people</b><small>Draft a message, share it yourself</small></span><Plus size={16} /></button>
          <div className="privacy-mini"><ShieldCheck size={15} /><span>No cloud uploads. No auto-messaging. Just your browser.</span></div>
        </section>
      </div>
    </div>
  )

  const renderExtract = () => (
    <div className="page-content">
      <div className="page-heading">
        <div><p className="kicker">PIXELS INTO PEOPLE</p><h1>Screenshot scanner</h1><p className="muted">Add WhatsApp screenshots. We’ll find the numbers; you’re always in control.</p></div>
        <button className="button secondary" onClick={() => startGame('dino')}><Gamepad2 size={16} /> Play a mini game</button>
      </div>
      <div className="extract-layout">
        <section className="card scan-card">
          <label className="field-label">BATCH NAME</label>
          <input className="text-input" placeholder="e.g. Sunday meetup crew" value={batchName} onChange={(event) => setBatchName(event.target.value)} />
          <label className="field-label country-label">COUNTRY MODE <span>required for local numbers</span></label>
          <select className="text-input" value={workspace.countryMode} onChange={(event) => changeCountryMode(event.target.value as CountryMode)}>
            <option value="ask">Ask me — don’t guess country</option>
            <option value="india">India only — validate +91 numbers</option>
            <option value="international">International — require +country code</option>
          </select>
          <input ref={inputRef} className="hidden-input" type="file" accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp" multiple onChange={(event) => { if (event.target.files) addFiles(event.target.files); event.currentTarget.value = '' }} />
          <button className={`dropzone ${isProcessing ? 'scanning' : ''}`} onClick={() => inputRef.current?.click()} onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); addFiles(event.dataTransfer.files) }}>
            <span className="drop-icon"><Upload size={19} /></span>
            <b>{isProcessing ? scanMessage : 'Drop your screenshots here'}</b>
            <span>{isProcessing ? `Reading the pixels · ${progress}%` : 'or browse JPG, PNG, WebP · more than one is fine'}</span>
            <span className="drop-hint">Local browser OCR · images are not uploaded</span>
          </button>
          {isProcessing && <div className="progress-track"><span style={{ width: `${progress}%` }} /></div>}
          {!!uploadItems.length && <div className="upload-files">
            {uploadItems.map((item) => <div className="upload-file" key={item.id}>
              <span className="upload-thumb"><FileImage size={16} /></span>
              <div><b>{item.file.name}</b><small>{(item.file.size / 1024 / 1024).toFixed(1)} MB · {item.status}</small></div>
              {!isProcessing && <button className="tiny-icon" onClick={() => removeUpload(item.id)} aria-label="Remove screenshot"><X size={15} /></button>}
              {item.status === 'Scanning...' && <LoaderCircle className="spin" size={16} />}
            </div>)}
          </div>}
          <button className="button primary wide" disabled={!uploadItems.some((item) => item.status === 'Ready to scan' || item.status === 'Ready to retry') || isProcessing || !loaded} onClick={() => void extractNumbers()}>
            {isProcessing ? <><LoaderCircle className="spin" size={16} /> Scanning...</> : uploadItems.some((item) => item.status === 'Ready to scan' || item.status === 'Ready to retry') ? <><Search size={16} /> Find numbers</> : <><CheckCheck size={16} /> Screenshots scanned</>}
          </button>
          <p className="fine-print"><ShieldCheck size={13} /> OCR engine and English model run in your browser. Screenshots stay on this device.</p>
        </section>
        <section className="card scan-side">
          <div className="section-title"><div><p className="kicker">THE PLAN</p><h2>Scan → review → save</h2></div><CircleHelp size={18} /></div>
          <ol className="steps">
            <li><span>01</span><div><b>Pick a batch name</b><small>Entries get one continuous number sequence.</small></div></li>
            <li><span>02</span><div><b>Choose a country mode</b><small>Unclear local numbers stay flagged.</small></div></li>
            <li><span>03</span><div><b>Review every match</b><small>Edit OCR mistakes before saving valid numbers.</small></div></li>
          </ol>
          <div className="scan-totals">
            <div><span>Scanned so far</span><b>{workspace.processedScreenshots} <small>shots</small></b></div>
            <div><span>Unique contacts</span><b>{workspace.contacts.length}</b></div>
            <div><span>Duplicates caught</span><b>{duplicateCount}</b></div>
          </div>
        </section>
      </div>
      {activeBatch && <section className="card detections-card">
        <div className="section-title"><div><p className="kicker">BATCH · {activeBatch.name}</p><h2>Review extracted numbers</h2></div><div className="detection-heading-actions">{workspace.batches.length > 1 && <select className="filter-select" aria-label="Choose batch to review" value={activeBatch.id} onChange={(event) => setReviewBatchId(event.target.value)}>{workspace.batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.name}</option>)}</select>}<span className="pill">{activeDetections.length} detected</span></div></div>
        {activeDetections.length ? <>
          <div className="detection-list">
            {activeDetections.map((detection) => <div className={`detection-row ${detection.status}`} key={detection.id}>
              <span className={`status-mark ${detection.status}`}>{detection.status === 'valid' || detection.status === 'imported' ? <Check size={14} /> : detection.status === 'duplicate' ? <CheckCheck size={14} /> : <CircleHelp size={14} />}</span>
              <div className="detection-input-wrap"><input value={detection.raw} onChange={(event) => void editDetection(detection, event.target.value)} aria-label="Edit detected phone number" /><small>{detection.screenshotName} · OCR {detection.confidence}%</small></div>
              <span className={`status-pill ${detection.status}`}>{detection.status === 'imported' ? 'Saved' : detection.status === 'valid' && detection.confidence < 65 ? 'Check OCR' : detection.status}</span>
              <span className="detection-reason">{detection.reason || detection.country}</span>
            </div>)}
          </div>
          <div className="detection-footer"><span>{activeDetections.filter((item) => item.status === 'valid').length} ready · {activeDetections.filter((item) => item.status === 'invalid').length} need a fix · {activeDetections.filter((item) => item.status === 'duplicate').length} duplicates</span>
            <button className="button primary" onClick={() => void importDetections()} disabled={!activeDetections.some((item) => item.status === 'valid')}><UserPlus size={16} /> Save valid contacts</button>
          </div>
        </> : <div className="empty-mini"><span>🔍</span><strong>No numbers in this batch yet.</strong><p>Once scanned, found numbers show up here for review.</p></div>}
      </section>}
    </div>
  )

  const renderContacts = () => (
    <div className="page-content">
      <div className="page-heading">
        <div><p className="kicker">YOUR PEOPLE</p><h1>Contacts <span className="title-count">{workspace.contacts.length}</span></h1><p className="muted">Unique members, numbered forever. Deleting one never recycles its Entry number.</p></div>
        <button className="button primary" onClick={() => setPage('Extract')}><Plus size={16} /> Add screenshots</button>
      </div>
      <section className="card data-card">
        <div className="toolbar">
          <div className="searchbox"><Search size={16} /><input placeholder="Search name, phone, entry #" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <select className="filter-select" value={batchFilter} onChange={(event) => setBatchFilter(event.target.value)}><option value="all">All batches</option>{workspace.batches.map((batch) => <option key={batch.id} value={batch.id}>{batch.name}</option>)}</select>
          <select className="filter-select" value={countryFilter} onChange={(event) => setCountryFilter(event.target.value)}><option value="all">All countries</option>{[...new Set(workspace.contacts.map((contact) => contact.country).filter(Boolean))].map((country) => <option key={country}>{country}</option>)}</select>
          <div className="export-actions"><button className="button secondary small" onClick={() => exportSelected('csv')}><Download size={14} /> CSV</button><button className="button secondary small" onClick={() => exportSelected('vcf')}><Smartphone size={14} /> VCF</button></div>
        </div>
        {selectedContactIds.length > 0 && <div className="selection-bar"><span>{selectedContactIds.length} selected</span><select className="filter-select" defaultValue="" onChange={(event) => { if (event.target.value) void assignSelected(event.target.value); event.target.value = '' }}><option value="" disabled>Assign to group…</option>{workspace.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select><button className="button danger small" onClick={() => void deleteSelectedContacts()}><Trash2 size={14} /> Delete</button></div>}
        <div className="table-wrap">
          <table className="data-table"><thead><tr><th><input type="checkbox" checked={filteredContacts.length > 0 && filteredContacts.every((contact) => selectedContactIds.includes(contact.id))} onChange={() => toggleAll(filteredContacts.map((contact) => contact.id))} aria-label="Select all visible contacts" /></th><th>ENTRY</th><th>NAME</th><th>MOBILE NUMBER</th><th>COUNTRY</th><th>BATCH</th><th>GROUPS</th><th>ADDED</th></tr></thead>
            <tbody>{filteredContacts.map((contact) => <tr key={contact.id}>
              <td><input type="checkbox" checked={selectedContactIds.includes(contact.id)} onChange={() => toggleSelected(contact.id)} aria-label={`Select ${contact.displayName}`} /></td>
              <td><span className="entry-badge">#{contact.entryNumber}</span></td>
              <td><input className="inline-edit name-edit" defaultValue={contact.displayName} onBlur={(event) => { if (event.target.value !== contact.displayName) void editContact(contact, { displayName: event.target.value }) }} aria-label="Edit contact name" /></td>
              <td><input className="inline-edit phone-edit" defaultValue={contact.phone} onBlur={(event) => { if (event.target.value !== contact.phone) void editContact(contact, { phone: event.target.value }) }} aria-label="Edit mobile number" /></td>
              <td>{contact.country || <span className="muted">—</span>}</td>
              <td><span className="batch-tag">{workspace.batches.find((batch) => batch.id === contact.batchId)?.name ?? 'Imported'}</span></td>
              <td>{workspace.memberships.filter((membership) => membership.contactId === contact.id).length || '—'}</td>
              <td>{new Date(contact.createdAt).toLocaleDateString()}</td>
            </tr>)}</tbody>
          </table>
          {!filteredContacts.length && <div className="empty-mini"><span>👋</span><strong>{workspace.contacts.length ? 'No contacts match that search.' : 'Your contact list is ready when you are.'}</strong><p>Extract screenshot numbers, review them, and save the valid ones.</p>{!workspace.contacts.length && <button className="button primary small" onClick={() => setPage('Extract')}>Scan screenshots</button>}</div>}
        </div>
        <div className="table-bottom"><span>Showing {filteredContacts.length} of {workspace.contacts.length} contacts</span><span>Entry numbers continue at <b>{workspace.nextEntryNumber}</b></span></div>
      </section>
      {(duplicateCount > 0 || invalidCount > 0) && <section className="card records-inspector">
        <div className="section-title"><div><p className="kicker">OCR AUDIT TRAIL</p><h2>Duplicates & invalid numbers</h2></div><span className="pill">{duplicateCount + invalidCount} records</span></div>
        <div className="audit-list">
          {workspace.detections.filter((detection) => detection.status === 'duplicate' || detection.status === 'invalid').map((detection) => (
            <div className="audit-item" key={detection.id}>
              <span className={`status-mark ${detection.status}`}>{detection.status === 'duplicate' ? <CheckCheck size={14} /> : <CircleHelp size={14} />}</span>
              <div><b>{detection.raw}</b><small>{workspace.batches.find((batch) => batch.id === detection.batchId)?.name ?? 'Unknown batch'} · {detection.screenshotName}</small></div>
              <span className={`status-pill ${detection.status}`}>{detection.status}</span>
              <small>{detection.reason}</small>
            </div>
          ))}
        </div>
      </section>}
    </div>
  )

  const renderGroups = () => (
    <div className="page-content">
      <div className="page-heading"><div><p className="kicker">COMMUNITY SPACES</p><h1>WhatsApp groups</h1><p className="muted">Save your group profiles and links. A link does not give this app access to your WhatsApp group or its members.</p></div></div>
      <div className="groups-layout">
        <section className="card group-form">
          <div className="section-title"><div><p className="kicker">{editingGroupId ? 'EDIT PROFILE' : 'NEW PROFILE'}</p><h2>{editingGroupId ? 'Update your group' : 'Add a group'}</h2></div><Users size={19} /></div>
          <label className="field-label">GROUP NAME</label><input className="text-input" placeholder="e.g. Sunday cyclists 🚴" value={groupName} onChange={(event) => setGroupName(event.target.value)} />
          <label className="field-label">INVITE LINK <span>optional, saved only on this device</span></label><input className="text-input" placeholder="https://chat.whatsapp.com/…" value={groupLink} onChange={(event) => setGroupLink(event.target.value)} />
          <button className="button primary wide" onClick={() => void saveGroup()}><Plus size={16} /> {editingGroupId ? 'Save changes' : 'Create group profile'}</button>
          {editingGroupId && <button className="text-button" onClick={() => { setEditingGroupId(''); setGroupName(''); setGroupLink('') }}>Cancel edit</button>}
          <p className="fine-print"><ShieldCheck size={13} /> Entry Manager never joins groups, reads members, or adds people automatically.</p>
        </section>
        <div className="group-list">
          {workspace.groups.map((group) => {
            const groupMemberships = workspace.memberships.filter((membership) => membership.groupId === group.id)
            const joined = groupMemberships.filter((membership) => membership.status === 'joined').length
            return <article className="card group-card" key={group.id}>
              <div className="group-card-head"><span className="group-avatar"><Users size={19} /></span><div><h2>{group.name}</h2><small>{groupMemberships.length} assigned · {joined} joined</small></div><button className="tiny-icon" onClick={() => deleteGroup(group)} aria-label="Delete group"><Trash2 size={16} /></button></div>
              <div className="group-stats"><span><b>{groupMemberships.length}</b> assigned</span><span><b>{groupMemberships.filter((membership) => membership.status === 'pending').length}</b> pending</span><span><b>{joined}</b> joined</span></div>
              <div className="group-link">{group.inviteLink ? <><Link2 size={14} /><span>{group.inviteLink}</span><button className="tiny-icon" onClick={() => void copyText(group.inviteLink, `Copied the invite link for ${group.name}.`)} aria-label="Copy invitation link"><Clipboard size={15} /></button></> : <span className="muted">No invitation link added</span>}</div>
              <div className="group-card-actions"><button className="button secondary small" onClick={() => { setEditingGroupId(group.id); setGroupName(group.name); setGroupLink(group.inviteLink) }}><Pencil size={14} /> Edit</button><button className="button secondary small" onClick={() => downloadContacts(workspace.contacts.filter((contact) => workspace.memberships.some((membership) => membership.contactId === contact.id && membership.groupId === group.id)), 'csv')}><Download size={14} /> Export</button><button className="button secondary small" onClick={() => { setPage('Invitations'); setInviteGroupId(group.id) }}><MessageCircle size={14} /> Invite</button></div>
            </article>
          })}
          {!workspace.groups.length && <div className="card empty-mini"><span>🫶</span><strong>No groups saved yet.</strong><p>Add a group name and optional invite link to start organizing.</p></div>}
        </div>
      </div>
    </div>
  )

  const renderInvitations = () => {
    const selectedGroup = workspace.groups.find((group) => group.id === inviteGroupId)
    const availableContacts = workspace.contacts.filter((contact) => {
      const matchesSearch = !search || `${contact.displayName} ${contact.phone} ${contact.entryNumber}`.toLowerCase().includes(search.toLowerCase())
      return matchesSearch && (!inviteGroupId || !workspace.memberships.some((membership) => membership.groupId === inviteGroupId && membership.contactId === contact.id && membership.status === 'joined'))
    })
    const message = invitationText.replaceAll('{link}', selectedGroup?.inviteLink ?? '[GROUP LINK]')
    return <div className="page-content">
      <div className="page-heading"><div><p className="kicker">YOUR INVITE, YOUR CALL</p><h1>Invitation manager</h1><p className="muted">Prepare a message and share it yourself. No bulk send, no auto-messaging.</p></div></div>
      <div className="invite-layout">
        <section className="card invite-compose">
          <label className="field-label">WHATSAPP GROUP</label>
          <select className="text-input" value={inviteGroupId} onChange={(event) => setInviteGroupId(event.target.value)}><option value="">Choose a group…</option>{workspace.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select>
          {selectedGroup && <div className="selected-group-note"><Link2 size={15} /><span>{selectedGroup.inviteLink || 'Add an invite link to this group profile to include it in the message.'}</span></div>}
          <label className="field-label">MESSAGE <span>use {'{link}'} wherever the invite link should go</span></label>
          <textarea className="message-editor" rows={5} value={invitationText} onChange={(event) => setInvitationText(event.target.value)} />
          <div className="message-preview"><span>PREVIEW</span><p>{message}</p></div>
          <div className="invite-actions"><button className="button secondary" onClick={() => void copyText(message, `Copied invitation message for ${selectedGroup?.name ?? 'group'}.`)}><Clipboard size={15} /> Copy message</button><a className={`button primary ${!selectedGroup?.inviteLink ? 'disabled-link' : ''}`} href={selectedGroup?.inviteLink ? `https://wa.me/?text=${encodeURIComponent(message)}` : undefined} target="_blank" rel="noreferrer" onClick={(event) => { if (!selectedGroup?.inviteLink) { event.preventDefault(); setError('Add a WhatsApp invite link before opening WhatsApp.') } }}><MessageCircle size={15} /> Open WhatsApp</a></div>
          <p className="fine-print"><ShieldCheck size={13} /> Review and send each invitation yourself. WhatsApp permissions apply.</p>
        </section>
        <section className="card invite-people">
          <div className="section-title"><div><p className="kicker">PICK YOUR PEOPLE</p><h2>Contacts to invite</h2></div><span className="pill">{selectedContactIds.length} selected</span></div>
          <div className="searchbox"><Search size={15} /><input placeholder="Find a contact…" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <div className="invite-contact-list">
            {availableContacts.map((contact) => <label className="invite-contact" key={contact.id}><input type="checkbox" checked={selectedContactIds.includes(contact.id)} onChange={() => toggleSelected(contact.id)} /><span><b>{contact.displayName}</b><small>{contact.phone} · Entry {contact.entryNumber}</small></span><span className="mini-entry">#{contact.entryNumber}</span></label>)}
            {!availableContacts.length && <div className="empty-mini"><span>🌱</span><strong>No contacts to invite.</strong><p>Add contacts first, or pick a different group.</p></div>}
          </div>
          <button className="button primary wide" disabled={!selectedGroup || !selectedContactIds.length} onClick={() => void inviteSelected()}><CheckCheck size={16} /> Mark selected as invited</button>
          <small className="invitation-hint">This only updates your local tracker. It does not send anything.</small>
        </section>
      </div>
    </div>
  }

  const renderTracker = () => {
    const memberships = workspace.memberships.filter((membership) => {
      const contact = workspace.contacts.find((item) => item.id === membership.contactId)
      const searchMatches = !search || `${contact?.phone ?? ''} ${contact?.displayName ?? ''} ${contact?.entryNumber ?? ''}`.toLowerCase().includes(search.toLowerCase())
      return searchMatches && (groupFilter === 'all' || membership.groupId === groupFilter) && (statusFilter === 'all' || membership.status === statusFilter)
    })
    return <div className="page-content">
      <div className="page-heading"><div><p className="kicker">HUMANS, NOT COUNTERS</p><h1>Member tracker</h1><p className="muted">Statuses and dates are admin-recorded. Joining is never verified automatically.</p></div></div>
      <div className="tracker-stats">{statusOptions.map((status) => <button key={status} className={`tracker-stat ${statusFilter === status ? 'chosen' : ''}`} onClick={() => setStatusFilter(statusFilter === status ? 'all' : status)}><span className={`tracker-dot ${status}`} /><span>{statusLabels[status]}</span><b>{workspace.memberships.filter((membership) => membership.status === status).length}</b></button>)}</div>
      <section className="card data-card">
        <div className="toolbar"><div className="searchbox"><Search size={16} /><input placeholder="Search name, phone, entry #" value={search} onChange={(event) => setSearch(event.target.value)} /></div>
          <select className="filter-select" value={groupFilter} onChange={(event) => setGroupFilter(event.target.value)}><option value="all">All groups</option>{workspace.groups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}</select>
          <select className="filter-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value as MemberStatus | 'all')}><option value="all">All statuses</option>{statusOptions.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}</select>
        </div>
        {selectedMemberships.length > 0 && <div className="selection-bar"><span>{selectedMemberships.length} selected member records</span><select className="filter-select" defaultValue="" onChange={(event) => { if (event.target.value) void updateSelectedStatus(event.target.value as MemberStatus); event.target.value = '' }}><option value="" disabled>Update status…</option>{statusOptions.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}</select></div>}
        <div className="table-wrap"><table className="data-table"><thead><tr><th><input type="checkbox" checked={memberships.length > 0 && memberships.every((membership) => selectedContactIds.includes(membership.contactId))} onChange={() => toggleAll(memberships.map((membership) => membership.contactId))} aria-label="Select all members" /></th><th>CONTACT</th><th>GROUP</th><th>STATUS</th><th>INVITED</th><th>JOINED</th><th>UPDATE STATUS</th></tr></thead><tbody>
          {memberships.map((membership) => {
            const contact = workspace.contacts.find((item) => item.id === membership.contactId)
            const group = workspace.groups.find((item) => item.id === membership.groupId)
            if (!contact) return null
            return <tr key={membership.id}><td><input type="checkbox" checked={selectedContactIds.includes(contact.id)} onChange={() => toggleSelected(contact.id)} aria-label={`Select ${contact.displayName}`} /></td><td><b>{contact.displayName}</b><small className="table-subtext">{contact.phone} · Entry {contact.entryNumber}</small></td><td>{group?.name ?? 'Removed group'}</td><td><span className={`member-status ${membership.status}`}>{statusLabels[membership.status]}</span></td><td>{membership.invitationDate ? new Date(membership.invitationDate).toLocaleDateString() : '—'}</td><td>{membership.joinedDate ? new Date(membership.joinedDate).toLocaleDateString() : '—'}</td><td><select className="filter-select status-select" value={membership.status} onChange={(event) => void updateMembershipStatus(membership, event.target.value as MemberStatus)}>{statusOptions.map((status) => <option key={status} value={status}>{statusLabels[status]}</option>)}</select></td></tr>
          })}
        </tbody></table>
          {!memberships.length && <div className="empty-mini"><span>📋</span><strong>No member records yet.</strong><p>Assign contacts to a group to begin tracking invitation status.</p><button className="button secondary small" onClick={() => setPage('Contacts')}>Go to contacts</button></div>}
        </div>
      </section>
    </div>
  }

  const renderSettings = () => (
    <div className="page-content">
      <div className="page-heading"><div><p className="kicker">YOUR DATA, YOUR RULES</p><h1>Settings & privacy</h1><p className="muted">Everything stays in this browser’s IndexedDB unless you export it.</p></div></div>
      <div className="settings-grid">
        <section className="card setting-card"><span className="setting-icon green"><ShieldCheck size={20} /></span><div><h2>Local-first storage</h2><p>Contacts, groups, batches, and tracker history are saved in this browser. Screenshots are processed locally and are not stored after extraction.</p><span className="setting-status"><span /> IndexedDB · ready</span></div></section>
        <section className="card setting-card"><span className="setting-icon violet"><Globe2 size={20} /></span><div><h2>Default phone mode</h2><p>Choose how unprefixed local numbers are handled during extraction.</p><select className="text-input" value={workspace.countryMode} onChange={(event) => changeCountryMode(event.target.value as CountryMode)}><option value="ask">Ask me — don’t guess</option><option value="india">India only</option><option value="international">International with +code</option></select></div></section>
        <section className="card setting-card"><span className="setting-icon orange"><FileJson size={20} /></span><div><h2>Backup & restore</h2><p>Download a JSON backup with your contacts, groups, entry counter, and history. Restore a backup on this device.</p><div className="setting-actions"><button className="button secondary small" onClick={backup}><ArrowDownToLine size={15} /> Download backup</button><button className="button secondary small" onClick={() => restoreInputRef.current?.click()}><ArrowUpFromLine size={15} /> Restore JSON</button></div><input ref={restoreInputRef} className="hidden-input" type="file" accept="application/json,.json" onChange={(event) => void restoreBackup(event.target.files?.[0])} /></div></section>
        <section className="card setting-card danger-setting"><span className="setting-icon red"><Trash2 size={20} /></span><div><h2>Clear local data</h2><p>Delete all contacts, batches, detection history, groups, invitations, and activity from this browser. This cannot be undone.</p><button className="button danger small" onClick={() => void clearAll()}><Trash2 size={14} /> Clear everything</button></div></section>
      </div>
      <section className="card privacy-callout"><ShieldCheck size={19} /><div><b>Privacy note</b><p>OCR happens entirely in your browser using the bundled Tesseract.js engine and English model. Your screenshots are never uploaded by this app. WhatsApp group links are stored locally and do not grant this app group access.</p></div></section>
    </div>
  )

  const pageRenderers: Record<Page, () => ReactElement> = {
    Overview: renderOverview,
    Extract: renderExtract,
    Contacts: renderContacts,
    Groups: renderGroups,
    Invitations: renderInvitations,
    Tracker: renderTracker,
    Settings: renderSettings,
  }

  if (!loaded) return <div className="loading-screen"><span className="brand-icon"><ContactRound size={20} /></span><p>Warming up your local workspace…</p></div>

  return (
    <div className="app-shell">
      {renderTopBar()}
      <div className="app-layout">
        {renderSideNav()}
        <main className="main-content">
          {error && <div className="global-error" role="alert"><CircleHelp size={16} /><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error"><X size={15} /></button></div>}
          {pageRenderers[page]()}
        </main>
      </div>
      <nav className="mobile-nav">{navigation.map(({ name, icon: Icon }) => <button className={page === name ? 'active' : ''} key={name} onClick={() => setPage(name)}><Icon size={18} /><small>{name}</small></button>)}</nav>
      {miniGame && <div className="modal-backdrop" role="presentation" onClick={() => setMiniGame(null)}><section className="game-modal" role="dialog" aria-modal="true" aria-label="Mini game" onClick={(event) => event.stopPropagation()}>
        <header className="game-header">
          <div><p className="kicker">A LITTLE SIDE QUEST <span>✦</span></p><h2>{miniGame === 'snake' ? 'Snack attack' : 'Dino dash'} <span>· a tiny brain break</span></h2></div>
          <button className="icon-btn game-close" onClick={() => setMiniGame(null)} aria-label="Close game"><X size={18} /></button>
        </header>
        <div className="game-toolbar">
          <div className="game-tabs" role="tablist" aria-label="Choose a mini game">
            <button className={miniGame === 'snake' ? 'chosen' : ''} role="tab" aria-selected={miniGame === 'snake'} onClick={() => startGame('snake')}>🐍 <span>Snack attack</span></button>
            <button className={miniGame === 'dino' ? 'chosen' : ''} role="tab" aria-selected={miniGame === 'dino'} onClick={() => startGame('dino')}>🦖 <span>Dino dash</span></button>
          </div>
          <button className="game-sound" onClick={() => setSoundEnabled((value) => !value)} aria-label={soundEnabled ? 'Mute game sounds' : 'Enable game sounds'}>{soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}<span>{soundEnabled ? 'Sound on' : 'Sound off'}</span></button>
        </div>
        <div className="game-scorebar">
          <span className="game-live"><i /> {gameOver ? 'ROUND OVER' : hasGameStarted ? 'IN THE ZONE' : 'READY WHEN YOU ARE'}</span>
          <span className="game-score"><small>SCORE</small><b aria-live="polite">{String(gameScore).padStart(2, '0')}</b></span>
        </div>
        {miniGame === 'snake' ? <div className="snake-stage">
          <div className="snake-board" aria-label="Snake game board. Swipe to steer." role="application" tabIndex={0} onPointerDown={handleGamePointerDown} onPointerUp={handleGamePointerUp} onPointerCancel={() => { gamePointerStartRef.current = null }}>
            {Array.from({ length: 144 }, (_, index) => {
              const x = index % 12
              const y = Math.floor(index / 12)
              const snakeIndex = snake.findIndex((part) => part.x === x && part.y === y)
              const isFood = snakeFood.x === x && snakeFood.y === y
              return <span key={index} className={`${snakeIndex >= 0 ? 'snake-cell' : ''} ${snakeIndex === 0 ? 'snake-head' : ''} ${snakeIndex === snake.length - 1 ? 'snake-tail' : ''} ${isFood ? 'food-cell' : ''}`} />
            })}
          </div>
          <span className="game-board-hint">Swipe anywhere on the board to steer</span>
        </div> : <div className="dino-stage">
          <div className="dino-board" aria-label="Dino dash game. Tap or swipe up to jump." role="application" tabIndex={0} onPointerDown={handleGamePointerDown} onPointerUp={handleGamePointerUp} onPointerCancel={() => { gamePointerStartRef.current = null }}>
            <span className="dino-sun" /><span className="dino-cloud cloud-one" /><span className="dino-cloud cloud-two" />
            <span className={`dino-runner ${dinoJumping ? 'jumping' : ''}`}>🦖</span>
            <span className="dino-cactus" style={{ left: `${dinoObstacle}%` }}>🌵</span>
            <span className="dino-ground" />
          </div>
          <span className="game-board-hint">Tap or swipe up to jump · dodge the prickly bits</span>
        </div>}
        {miniGame === 'snake' ? <div className="snake-controls" aria-label="Snake direction controls">
          <button onClick={() => changeSnakeDirection({ x: 0, y: -1 })} aria-label="Move up">↑</button>
          <button onClick={() => changeSnakeDirection({ x: -1, y: 0 })} aria-label="Move left">←</button>
          <button onClick={() => changeSnakeDirection({ x: 0, y: 1 })} aria-label="Move down">↓</button>
          <button onClick={() => changeSnakeDirection({ x: 1, y: 0 })} aria-label="Move right">→</button>
        </div> : <button className="button primary game-jump" onClick={jumpDino}>Jump <span>· Space / ↑</span></button>}
        {gameOver && <p className="game-over">{miniGame === 'dino' ? 'Bonk! That cactus had main-character energy.' : 'Oops, you bonked the wall. One more round?'}</p>}
        <footer className="game-footer">
          <span>{miniGame === 'snake' ? 'Arrow keys work too.' : 'Jump at the last second for extra style.'} OCR keeps running in the background.</span>
          <div className="game-footer-actions">
            <button className="button secondary small" onClick={() => gameOver ? startGame(miniGame) : setHasGameStarted((running) => !running)}>{gameOver ? 'Play again' : hasGameStarted ? 'Pause' : 'Start'}</button>
            <button className="button secondary small" onClick={() => startGame(miniGame)}><ArrowUpFromLine size={14} /> Restart</button>
          </div>
        </footer>
      </section></div>}
    </div>
  )
}

export default App
