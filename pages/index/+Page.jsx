import {memo, useCallback, useEffect, useMemo, useRef, useState} from 'react'
import './redesign.css'
import {
    ArrowRight,
    Check,
    ChevronDown,
    CirclePlus,
    CloudSun,
    Eraser,
    ImagePlus,
    Layers3,
    Moon,
    Pencil,
    Plus,
    Search,
    Shirt,
    SlidersHorizontal,
    Sparkles,
    Sun,
    Trash2,
    X
} from 'lucide-react'

const initialItems = []
const stockItemIds = new Set([1, 2, 3, 4, 5, 6, 7, 8])
const photo = (id, w = 640) => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=${w}&q=85`
const itemPhoto = (item, w = 640) => item.imageData || photo(item.image, w)
const imageColorCache = new Map()

function dominantImageColor(image) {
    try {
        const canvas = document.createElement('canvas')
        canvas.width = canvas.height = 32
        const context = canvas.getContext('2d', {willReadFrequently: true})
        if (!context || !image.naturalWidth) return null
        context.drawImage(image, 0, 0, 32, 32)
        const pixels = context.getImageData(0, 0, 32, 32).data
        const buckets = new Map()
        for (let index = 0; index < pixels.length; index += 16) {
            if (pixels[index + 3] < 128) continue
            const red = pixels[index], green = pixels[index + 1], blue = pixels[index + 2]
            const max = Math.max(red, green, blue), min = Math.min(red, green, blue)
            const saturation = max ? (max - min) / max : 0
            if (max > 242 && saturation < .16) continue
            const key = [red, green, blue].map(value => Math.round(value / 32) * 32).join(',')
            const bucket = buckets.get(key) || {count: 0, saturation: 0}
            bucket.count += 1
            bucket.saturation += saturation
            buckets.set(key, bucket)
        }
        if (!buckets.size) return null
        const [key] = [...buckets.entries()].sort((a, b) => {
            const score = bucket => bucket.count * (.55 + bucket.saturation / bucket.count)
            return score(b[1]) - score(a[1])
        })[0]
        return 'rgb(' + key.split(',').map(value => Math.min(255, Number(value))).join(', ') + ')'
    } catch {
        return null
    }
}

function applyImageBackdrop(event) {
    const image = event.currentTarget
    const source = image.currentSrc || image.src
    const cacheKey = source.startsWith('data:') ? source : source.replace(/([?&])w=\d+/, '$1w=*')
    let color = imageColorCache.get(cacheKey)
    if (!imageColorCache.has(cacheKey)) {
        color = dominantImageColor(image)
        imageColorCache.set(cacheKey, color)
    }
    if (!color) return
    image.closest('.collage-item, .closet-photo, .editor-item, .detail-piece-section article')?.style.setProperty('--photo-dominant', color)
    const collage = image.closest('.outfit-collage')
    if (!collage) return
    const colors = [...collage.querySelectorAll('.collage-item')]
        .map(piece => piece.style.getPropertyValue('--photo-dominant'))
        .filter(Boolean)
    if (!colors.length) return
    const active = colors.map(value => {
        const [red, green, blue] = value.match(/\d+/g).map(Number)
        return {value, energy: Math.max(red, green, blue) - Math.min(red, green, blue)}
    }).sort((a, b) => b.energy - a.energy)[0].value
    collage.closest('.look-image, .detail-composition')?.style.setProperty('--outfit-dominant', active)
}

async function removeImageBackground(source) {
    const removeBackground = (await import('@imgly/background-removal')).default
    const cutout = await removeBackground(source, {model: 'isnet_fp16', output: {format: 'image/png'}})
    const bitmap = await createImageBitmap(cutout)
    const scale = Math.min(1, 1000 / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Не удалось подготовить изображение')
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    return canvas.toDataURL('image/webp', 0.9)
}

function readImageAsWebp(file) {
    return new Promise((resolve, reject) => {
        const url = URL.createObjectURL(file)
        const image = new Image()
        image.onload = () => {
            const scale = Math.min(1, 1000 / Math.max(image.naturalWidth, image.naturalHeight))
            const canvas = document.createElement('canvas')
            canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
            canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
            const context = canvas.getContext('2d')
            if (!context) {
                URL.revokeObjectURL(url);
                reject(new Error('Не удалось открыть изображение'));
                return
            }
            context.drawImage(image, 0, 0, canvas.width, canvas.height)
            URL.revokeObjectURL(url)
            resolve(canvas.toDataURL('image/webp', 0.88))
        }
        image.onerror = () => {
            URL.revokeObjectURL(url);
            reject(new Error('Не удалось открыть изображение'))
        }
        image.src = url
    })
}

const initialLooks = []
const stockLookIds = new Set([1, 2, 3, 4])
const categories = ['Все вещи', 'Верх', 'Низ', 'Обувь', 'Аксессуары']
const colors = ['Все', 'Белый', 'Бежевый', 'Синий', 'Черный', 'Коричневый', 'Серый']
let lookbookDbPromise

function openLookbookDb() {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('IndexedDB недоступна'))
    if (!lookbookDbPromise) lookbookDbPromise = new Promise((resolve, reject) => {
        const request = indexedDB.open('loom-lookbook', 1)
        request.onupgradeneeded = () => request.result.createObjectStore('state')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
    })
    return lookbookDbPromise
}

const readLegacyCollection = key => {
    try {
        const value = localStorage.getItem(key)
        return value ? JSON.parse(value) : undefined
    } catch {
        return undefined
    }
}
const readDbValue = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
})

async function saveLookbookState(items, looks) {
    const db = await openLookbookDb()
    await new Promise((resolve, reject) => {
        const transaction = db.transaction('state', 'readwrite')
        const store = transaction.objectStore('state')
        store.put(items, 'items')
        store.put(looks, 'looks')
        transaction.oncomplete = resolve
        transaction.onerror = () => reject(transaction.error)
        transaction.onabort = () => reject(transaction.error)
    })
}

const LookCard = memo(function LookCard({look, items, onClick, onChoose, featured = false, chosen = false}) {
    const pieces = useMemo(() => look.items.map(id => items.find(i => i.id === id)).filter(Boolean), [look.items, items])
    return <article data-look-id={look.id} className={`look-card ${featured ? 'is-featured' : ''} ${chosen ? 'is-chosen' : ''}`}
                    onClick={() => onClick(look)} role="button" tabIndex={0}
                    onKeyDown={event => {
                        if (event.key === 'Enter' || event.key === ' ') {
                            event.preventDefault();
                            onClick(look)
                        }
                    }}>
        <div className={`look-image ${look.background}`}><OutfitCollage pieces={pieces} priority={featured}/></div>
        <div className="look-card-info">
            <h3>{look.title}</h3>
            <ul className="outfit-item-list">{pieces.slice(0, 4).map(item => <li key={item.id}>{item.name}</li>)}</ul>
        </div>
        <button className="open-look" onClick={e => {
            e.stopPropagation();
            onChoose(look)
        }}>{chosen ? 'Выбранный образ' : 'Выбрать образ'} <ArrowRight size={13}/></button>
        {!featured && <div className="shadow" aria-hidden="true"/>}
    </article>
})

const OutfitCollage = memo(function OutfitCollage({pieces, priority = true}) {
    const sections = [
        {key: 'upper', title: 'Верх', types: ['Верх']},
        {key: 'lower', title: 'Низ', types: ['Низ']},
        {key: 'accessories', title: 'Аксессуары', types: ['Аксессуары', 'Обувь']}
    ]
    return <div className="outfit-collage">
        <div className="collage-backdrop"/>
        {sections.map(section => <div className={`collage-section collage-section-${section.key}`} key={section.key}>
            <span className="collage-section-title">{section.title}</span>
            <div className="collage-section-items">{pieces.filter(item => section.types.includes(item.type)).map(item => {
                const itemPosition = item.type === 'Низ' ? 'collage-piece-bottom' :
                    item.type === 'Обувь' ? 'collage-piece-shoe' :
                        item.type === 'Верх' ? 'collage-piece-top' : 'collage-piece-accessory'
                return <div className={`collage-item ${itemPosition}`} key={item.id}>
                    <img crossOrigin="anonymous" loading={priority ? 'eager' : 'lazy'} decoding="async"
                         onLoad={applyImageBackdrop} src={itemPhoto(item, 600)} alt={item.name}/>
                </div>
            })}</div>
        </div>)}</div>
})

function LookPieceSections({pieces}) {
    const sections = [
        {title: 'Верх', types: ['Верх']},
        {title: 'Низ и обувь', types: ['Низ', 'Обувь']},
        {title: 'Аксессуары', types: ['Аксессуары']}
    ]
    return <div className="detail-sections">{sections.map(section => <section className="detail-piece-section"
                                                                              key={section.title}>
        <h3>{section.title}</h3>
        <div>{pieces.filter(item => section.types.includes(item.type)).map(item => <article key={item.id}><img
            crossOrigin="anonymous" loading="lazy" decoding="async" onLoad={applyImageBackdrop}
            src={itemPhoto(item, 180)} alt=""/><span>{item.name}</span><small>{item.type}</small>
        </article>)}{!pieces.some(item => section.types.includes(item.type)) &&
            <p className="empty-piece-section">Пока нет вещей</p>}</div>
    </section>)}</div>
}

export default function Page() {
    const [items, setItems] = useState(initialItems)
    const [looks, setLooks] = useState(initialLooks)
    const [category, setCategory] = useState('Все вещи')
    const [color, setColor] = useState('Все')
    const [query, setQuery] = useState('')
    const [showAllItems, setShowAllItems] = useState(false)
    const [editor, setEditor] = useState(false)
    const [spaces, setSpaces] = useState([{id: 1, name: 'Верх', type: 'верх', position: 'top'}, {
        id: 2,
        name: 'Низ',
        type: 'низ',
        position: 'bottom'
    }, {id: 3, name: 'Обувь', type: 'обувь', position: 'shoes'}, {
        id: 4,
        name: 'Аксессуар',
        type: 'аксессуар',
        position: 'right'
    }])
    const [dropped, setDropped] = useState({})
    const [adding, setAdding] = useState(false)
    const [editingItem, setEditingItem] = useState(null)
    const [newName, setNewName] = useState('')
    const [newCategory, setNewCategory] = useState('Верх')
    const [newPhoto, setNewPhoto] = useState('')
    const [photoStatus, setPhotoStatus] = useState('')
    const [processingItem, setProcessingItem] = useState(null)
    const [saved, setSaved] = useState(false)
    const [dark, setDark] = useState(() => {
        try {
            return typeof window === 'undefined' || window.localStorage.getItem('loom-theme-v4') !== 'light'
        } catch {
            return true
        }
    })
    const [storageReady, setStorageReady] = useState(false)
    const [weather, setWeather] = useState(null)
    const [weatherStatus, setWeatherStatus] = useState('loading')
    const [weatherCity, setWeatherCity] = useState('Москва')
    const [weatherCityInput, setWeatherCityInput] = useState('Москва')
    const [weatherLocation, setWeatherLocation] = useState('')
    const [draftTitle, setDraftTitle] = useState('Новый образ')
    const [draftDescription, setDraftDescription] = useState('')
    const [editingLook, setEditingLook] = useState(null)
    const [selectedLook, setSelectedLook] = useState(null)
    const [activeLookId, setActiveLookId] = useState(null)
    const activeLookIdRef = useRef(activeLookId)
    activeLookIdRef.current = activeLookId
    const [chosenLookId, setChosenLookId] = useState(null)
    const scrollRef = useRef(null)
    const activeLookFrameRef = useRef(null)
    const hasCenteredLooksRef = useRef(false)
    const filtered = useMemo(() => items.filter(i => (category === 'Все вещи' || i.type === category) && (color === 'Все' || i.color === color) && i.name.toLowerCase().includes(query.toLowerCase())), [items, category, color, query])
    const updateActiveLook = () => {
        if (activeLookFrameRef.current !== null) return
        activeLookFrameRef.current = requestAnimationFrame(() => {
            activeLookFrameRef.current = null
            const track = scrollRef.current
            if (!track) return
            const center = track.getBoundingClientRect().left + track.clientWidth / 2
            const cards = track.querySelectorAll('.look-card')
            let closestId = null
            let shortestDistance = Infinity
            for (const card of cards) {
                const rect = card.getBoundingClientRect()
                const distance = Math.abs(rect.left + rect.width / 2 - center)
                if (distance < shortestDistance) {
                    closestId = Number(card.dataset.lookId)
                    shortestDistance = distance
                }
            }
            if (closestId !== null) setActiveLookId(current => current === closestId ? current : closestId)
        })
    }
    const centerLook = useCallback((lookId) => {
        const track = scrollRef.current
        const card = track?.querySelector('[data-look-id="' + lookId + '"]')
        if (!track || !card) return
        card.scrollIntoView({behavior: 'smooth', block: 'nearest', inline: 'center'})
    }, [])
    const activateLook = useCallback(look => {
        if (look.id === activeLookIdRef.current) setSelectedLook(look)
        else centerLook(look.id)
    }, [centerLook])
    const chooseLook = useCallback(look => setChosenLookId(look.id), [])
    useEffect(() => () => {
        if (activeLookFrameRef.current !== null) cancelAnimationFrame(activeLookFrameRef.current)
    }, [])
    useEffect(() => {
        if (!looks.length) {
            hasCenteredLooksRef.current = false
            setActiveLookId(null)
            setChosenLookId(null)
            return
        }
        if (!looks.some(look => look.id === activeLookId)) setActiveLookId(looks[Math.floor(looks.length / 2)].id)
        if (chosenLookId !== null && !looks.some(look => look.id === chosenLookId)) setChosenLookId(null)
    }, [looks, activeLookId, chosenLookId])
    useEffect(() => {
        if (activeLookId !== null && !hasCenteredLooksRef.current) {
            hasCenteredLooksRef.current = true
            requestAnimationFrame(() => centerLook(activeLookId))
        }
    }, [activeLookId])
    useEffect(() => {
        const track = scrollRef.current
        if (!track) return
        const handleWheel = event => {
            if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
            event.preventDefault()
            track.scrollLeft += event.deltaY
        }
        track.addEventListener('wheel', handleWheel, {passive: false})
        return () => track.removeEventListener('wheel', handleWheel)
    }, [])
    useEffect(() => {
        let active = true
        const load = async () => {
            let savedItems = readLegacyCollection('loom-items')
            let savedLooks = readLegacyCollection('loom-looks')
            try {
                const db = await openLookbookDb()
                const transaction = db.transaction('state', 'readonly')
                const store = transaction.objectStore('state')
                const [dbItems, dbLooks] = await Promise.all([readDbValue(store.get('items')), readDbValue(store.get('looks'))])
                if (Array.isArray(dbItems)) savedItems = dbItems
                if (Array.isArray(dbLooks)) savedLooks = dbLooks
            } catch (error) {
                console.warn('Using local browser storage for the wardrobe:', error)
            }
            if (!active) return
            if (Array.isArray(savedItems)) setItems(savedItems.filter(item => !stockItemIds.has(item.id)))
            if (Array.isArray(savedLooks)) setLooks(savedLooks.filter(look => !stockLookIds.has(look.id)))
            setStorageReady(true)
        }
        load()
        return () => {
            active = false
        }
    }, [])
    useEffect(() => {
        if (!storageReady) return
        saveLookbookState(items, looks).catch(error => {
            console.error('Could not save the wardrobe:', error)
            try {
                localStorage.setItem('loom-items', JSON.stringify(items))
                localStorage.setItem('loom-looks', JSON.stringify(looks))
            } catch (fallbackError) {
                console.error('Browser storage is full or unavailable:', fallbackError)
            }
        })
    }, [items, looks, storageReady])
    const fetchWeather = async (latitude, longitude, location) => {
        const url = `https://api.open-meteo.com/v1/forecast?latitude=${latitude}&longitude=${longitude}&current=temperature_2m,apparent_temperature,weather_code&timezone=auto`
        const response = await fetch(url)
        if (!response.ok) throw new Error('Weather request failed')
        const data = await response.json()
        setWeather({
            temp: Math.round(data.current.temperature_2m),
            feels: Math.round(data.current.apparent_temperature),
            code: data.current.weather_code
        })
        setWeatherLocation(location)
        setWeatherStatus('ready')
    }
    const fetchCityWeather = async (name) => {
        const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=ru&format=json`
        const geoResponse = await fetch(geoUrl)
        if (!geoResponse.ok) throw new Error('Location request failed')
        const geoData = await geoResponse.json()
        const place = geoData.results?.[0]
        if (!place) throw new Error('City not found')
        const label = [place.name, place.admin1].filter((part, index, list) => part && list.indexOf(part) === index).join(', ')
        setWeatherCity(place.name)
        setWeatherCityInput(place.name)
        await fetchWeather(place.latitude, place.longitude, label)
    }
    const loadWeather = () => {
        setWeatherStatus('loading')
        const fallback = () => fetchCityWeather(weatherCity || 'Москва').catch(() => setWeatherStatus('unavailable'))
        if (!navigator.geolocation) {
            fallback();
            return
        }
        navigator.geolocation.getCurrentPosition(({coords}) => {
            fetchWeather(coords.latitude, coords.longitude, 'Текущая геолокация').catch(fallback)
        }, fallback, {timeout: 7000, maximumAge: 15 * 60 * 1000})
    }
    useEffect(() => {
        loadWeather()
    }, [])
    const addSpace = () => setSpaces(s => [...s, {
        id: Date.now(),
        name: 'Аксессуар',
        type: 'аксессуар',
        position: 'right'
    }])
    const toggleTheme = () => {
        const next = !dark
        setDark(next)
        try {
            localStorage.setItem('loom-theme-v4', next ? 'dark' : 'light')
        } catch { /* The switch still works for this page session. */
        }
    }
    useEffect(() => {
        const background = dark ? '#111111' : '#ffffff'
        document.documentElement.style.backgroundColor = background
        document.body.style.backgroundColor = background
    }, [dark])
    const dropItem = (item) => {
        const categoryToPositions = {'Верх': ['top'], 'Низ': ['bottom'], 'Обувь': ['shoes'], 'Аксессуары': ['right']}
        const positions = categoryToPositions[item.type] || ['top']
        const target = positions.map(position => spaces.find(space => space.position === position && !dropped[space.id])).find(Boolean)
        if (target) setDropped(current => ({...current, [target.id]: [item]}))
        else {
            let id = Date.now()
            while (spaces.some(space => space.id === id)) id += 1
            const position = positions.find(position => !spaces.some(space => space.position === position)) || positions[0]
            setSpaces(current => [...current, {
                id,
                name: item.type === 'Аксессуары' ? 'Аксессуар' : item.type,
                type: item.type.toLowerCase(),
                position
            }])
            setDropped(current => ({...current, [id]: [item]}))
        }
    }
    const openAddItem = () => {
        setEditingItem(null);
        setNewName('');
        setNewCategory('Верх');
        setNewPhoto('');
        setPhotoStatus('');
        setAdding(true)
    }
    const openEditItem = (item) => {
        setEditingItem(item);
        setNewName(item.name);
        setNewCategory(item.type);
        setNewPhoto(item.imageData || '');
        setPhotoStatus('');
        setAdding(true)
    }
    const readPhoto = async (file) => {
        if (!file) return
        if (!file.type.startsWith('image/')) return
        setPhotoStatus('Удаляем фон…')
        try {
            setNewPhoto(await removeImageBackground(file))
            setPhotoStatus('Фон удалён · прозрачный PNG')
        } catch (error) {
            console.error('Background removal failed:', error)
            try {
                setNewPhoto(await readImageAsWebp(file))
                setPhotoStatus('Не получилось удалить фон. Фото добавлено без обработки.')
            } catch {
                setPhotoStatus('Не удалось загрузить фото. Попробуй другое изображение.')
            }
        }
    }
    const cutoutItem = async (item) => {
        if (processingItem) return
        setProcessingItem(item.id)
        try {
            const response = await fetch(itemPhoto(item, 1000))
            if (!response.ok) throw new Error('Не удалось загрузить исходное фото')
            const imageData = await removeImageBackground(await response.blob())
            setItems(current => current.map(value => value.id === item.id ? {...value, imageData} : value))
        } catch (error) {
            console.error('Background removal failed:', error)
            window.alert('Не удалось удалить фон. Проверь подключение и попробуй ещё раз.')
        } finally {
            setProcessingItem(null)
        }
    }
    const editLook = (look) => {
        const positions = {'Верх': 'top', 'Низ': 'bottom', 'Обувь': 'shoes', 'Аксессуары': 'right'}
        const nextSpaces = [
            {id: 1, name: 'Верх', type: 'верх', position: 'top'},
            {id: 2, name: 'Низ', type: 'низ', position: 'bottom'},
            {id: 3, name: 'Обувь', type: 'обувь', position: 'shoes'},
            {id: 4, name: 'Аксессуар', type: 'аксессуар', position: 'right'}
        ]
        const nextDropped = {}
        look.items.map(id => items.find(item => item.id === id)).filter(Boolean).forEach((item, index) => {
            const position = positions[item.type] || 'top'
            let slot = nextSpaces.find(space => space.position === position && !nextDropped[space.id])
            if (!slot) {
                slot = {
                    id: Date.now() + index,
                    name: position === 'right' ? 'Аксессуар' : item.type,
                    type: item.type.toLowerCase(),
                    position
                }
                nextSpaces.push(slot)
            }
            nextDropped[slot.id] = [item]
        })
        setSpaces(nextSpaces)
        setDropped(nextDropped)
        setDraftTitle(look.title)
        setDraftDescription(look.description || look.note || '')
        setEditingLook(look.id)
        setSelectedLook(null)
        setEditor(true)
    }
    const deleteLook = (look) => {
        if (!window.confirm(`Удалить образ «${look.title}»?`)) return
        setLooks(current => current.filter(value => value.id !== look.id))
        setSelectedLook(null)
    }
    const saveLook = () => {
        const ids = Object.values(dropped).flat().map(i => i.id)
        if (!ids.length && !editingLook) return
        if (editingLook) {
            setLooks(current => current.map(look => look.id === editingLook ? {
                ...look,
                title: draftTitle.trim() || 'Новый образ',
                note: draftDescription.trim() || 'Собранный тобой образ',
                description: draftDescription.trim(),
                items: ids
            } : look))
        } else {
            setLooks(current => [{
                id: Date.now(),
                title: draftTitle.trim() || 'Новый образ',
                note: draftDescription.trim() || 'Собранный тобой образ',
                description: draftDescription.trim(),
                season: weather ? `СЕЙЧАС · ${weather.temp}°` : 'МОЙ ОБРАЗ',
                date: 'Только что',
                items: ids,
                background: 'look-sand',
                image: 'photo-1529139574466-a303027c1d8b'
            }, ...current])
        }
        setEditor(false);
        setEditingLook(null);
        setDropped({});
        setDraftTitle('Новый образ');
        setDraftDescription('');
        setSaved(true);
        setTimeout(() => setSaved(false), 2600)
    }
    const addItem = (e) => {
        e.preventDefault()
        if (!newName.trim()) return
        if (editingItem) {
            setItems(current => current.map(item => item.id === editingItem.id ? {
                ...item,
                name: newName.trim(),
                type: newCategory,
                imageData: newPhoto || undefined
            } : item))
        } else {
            setItems(current => [{
                id: Date.now(),
                name: newName.trim(),
                type: newCategory,
                color: 'Бежевый',
                tone: '#c4aa8d',
                image: 'photo-1591047139829-d91aecb6caea',
                imageData: newPhoto || undefined
            }, ...current])
        }
        setNewName('');
        setNewPhoto('');
        setEditingItem(null);
        setAdding(false)
    }
    const deleteItem = (item) => {
        setItems(current => current.filter(value => value.id !== item.id))
        setLooks(current => current.map(look => ({...look, items: look.items.filter(id => id !== item.id)})))
    }
    const handleDrop = (e) => {
        e.preventDefault();
        const id = Number(e.dataTransfer.getData('text/plain'));
        const item = items.find(i => i.id === id);
        if (item) dropItem(item)
    }
    const weatherText = weather ? (weather.code === 0 ? 'Ясно' : weather.code < 4 ? 'Переменная облачность' : weather.code < 70 ? 'Возможен дождь' : 'Погодные осадки') : weatherStatus === 'loading' ? 'Загружаем погоду…' : 'Не удалось получить погоду'
    return <main data-theme={dark ? 'dark' : 'light'} className={`app-shell ${dark ? 'theme-dark' : 'theme-light'}`}
                 style={{
                     '--page-bg': dark ? '#0d1117' : '#ffffff',
                     '--surface-bg': dark ? '#161b22' : '#ffffff',
                     '--subtle-bg': dark ? '#0d1117' : '#f6f8fa',
                     '--page-text': dark ? '#e6edf3' : '#1f2328',
                     '--page-muted': dark ? '#8b949e' : '#656d76',
                     '--page-border': dark ? '#30363d' : '#d0d7de'
                 }}>
        <aside className="sidebar"><div className="user-panel-head"><strong>user</strong><span className="user-avatar"/></div><a href="#home" className="brand"><span className="brand-mark">l</span>loom<span
            className="brand-dot">.</span></a>
            <div className="side-label">ТВОЁ ПРОСТРАНСТВО</div>
            <a className="nav-item active" href="#home"><Layers3 size={17}/>Мои аутфиты<span
                className="nav-count">{looks.length}</span></a><a className="nav-item" href="#closet"><Shirt size={17}/>Гардероб<span
                className="nav-count">{items.length}</span></a>
            <div className="sidebar-divider"/>
            <div className="side-label">ТВОЙ МОМЕНТ</div>
            <div className="weather-card">
                <div className="weather-top"><CloudSun size={18}/><span>{weatherLocation || 'ПОГОДА РЯДОМ'}</span></div>
                <strong>{weather ? `${weather.temp}°` : '—°'}</strong><p>{weatherText}</p>
                <div className="weather-line">
                    <span>{weather ? `Ощущается как ${weather.feels}°` : 'Погода по городу'}</span><Sparkles size={14}/>
                </div>
                <form className="weather-city-form" onSubmit={e => {
                    e.preventDefault();
                    if (!weatherCityInput.trim()) return;
                    setWeatherCity(weatherCityInput.trim());
                    setWeatherStatus('loading');
                    fetchCityWeather(weatherCityInput.trim()).catch(() => setWeatherStatus('unavailable'))
                }}><input aria-label="Город для погоды" value={weatherCityInput}
                          onChange={e => setWeatherCityInput(e.target.value)} placeholder="Укажи город"/>
                    <button type="submit"
                            disabled={weatherStatus === 'loading'}>{weatherStatus === 'loading' ? '…' : 'Обновить'}</button>
                </form>
            </div>
            <button className="panel-theme-toggle" onClick={toggleTheme} title={dark ? 'Светлая тема' : 'Тёмная тема'} aria-label={dark ? 'Включить белую тему' : 'Включить тёмную тему'}>{dark ? <Sun size={18}/> : <Moon size={18}/>}</button>
            <a className="weather-credit" href="https://open-meteo.com/" target="_blank" rel="noreferrer">Weather data
                by Open-Meteo</a></aside>
        <section className="main-content" id="home">
            <header className="topbar">
                <div className="breadcrumb">Мой гардероб <span>/</span> <b>Аутфиты</b></div>
                <div className="top-actions"><span className="today-pill"><span/>Твой стиль в потоке</span>
                    <button className="theme-toggle" onClick={toggleTheme} title={dark ? 'Светлая тема' : 'Тёмная тема'}
                            aria-label={dark ? 'Включить белую тему' : 'Включить тёмную тему'}>{dark ?
                        <Sun size={16}/> : <Moon size={16}/>}</button>
                </div>
            </header>
            <div className="page-wrap">
                <section className="welcome-row">
                    <div>
                        <div className="eyebrow"><span/>PERSONAL LOOKBOOK</div>
                        <h1>My outfits</h1></div>
                    <div className="summary-card">
                        <div className="summary-icon"><Sparkles size={18}/></div>
                        <div><span>УЖЕ СОБРАНО</span><strong>{String(looks.length).padStart(2, '0')}
                            <small>образа</small></strong></div>
                        <div className="summary-rule"/>
                        <div className="mini-stack">{looks.slice(0, 3).map((look, i) => {
                            const item = items.find(value => look.items.includes(value.id));
                            return item ?
                                <img key={look.id} style={{zIndex: 4 - i}} src={itemPhoto(item, 90)} alt=""/> : null
                        })}</div>
                    </div>
                </section>
                <section className="looks-section">
                    <div className="section-heading">
                        <h2>My outfits</h2>
                        <button className="create-card" aria-label="Добавить аутфит" title="Добавить аутфит" onClick={() => {
                            setEditingLook(null);
                            setDropped({});
                            setDraftTitle('Новый образ');
                            setDraftDescription('');
                            setEditor(true)
                        }}><span className="create-circle"><Plus size={20}/></span><strong>Собрать новый образ</strong></button>
                    </div>
                    <div className="look-track" ref={scrollRef} onScroll={updateActiveLook}>
                        {looks.map(look => <LookCard key={look.id} look={look} items={items}
                                                                      featured={look.id === activeLookId}
                                                                      chosen={look.id === chosenLookId}
                                                                      onClick={activateLook}
                                                                      onChoose={chooseLook}/>)}
                    </div>
                </section>
                <section className="closet-section" id="closet">
                    <div className="closet-heading">
                        <div>
                            <div className="eyebrow quiet">МАЛЕНЬКИЕ ДЕТАЛИ · БОЛЬШОЕ НАСТРОЕНИЕ</div>
                            <h2>My clothes <span>{items.length}</span></h2></div>
                        <button className="add-closet" onClick={openAddItem}><Plus size={16}/>Добавить вещь</button>
                    </div>
                    <div className="filter-row">
                        <div className="category-tabs">{categories.map(c => <button key={c}
                                                                                    className={category === c ? 'selected' : ''}
                                                                                    onClick={() => setCategory(c)}>{c}</button>)}</div>
                        <div className="filter-tools"><label className="search-box"><Search size={15}/><input
                            placeholder="Найти вещь" value={query} onChange={e => setQuery(e.target.value)}/></label>
                            <div className="color-filter"><SlidersHorizontal size={15}/><select
                                aria-label="Фильтр по цвету" value={color}
                                onChange={e => setColor(e.target.value)}>{colors.map(c => <option
                                key={c}>{c}</option>)}</select><ChevronDown size={13}/></div>
                        </div>
                    </div>
                    <div className="closet-grid">{(showAllItems ? filtered : filtered.slice(0, 4)).map(item => <article
                        className="closet-item" key={item.id} draggable
                        onDragStart={e => e.dataTransfer.setData('text/plain', String(item.id))}>
                        <div className={`closet-photo ${item.imageData ? 'has-custom-photo' : ''}`}><img
                            crossOrigin="anonymous" loading="lazy" decoding="async" onLoad={applyImageBackdrop}
                            src={itemPhoto(item, 330)} alt={item.name}/><span className="item-type">{item.type}</span>
                            <div className="item-actions">
                                <button disabled={processingItem === item.id} onClick={e => {
                                    e.stopPropagation();
                                    cutoutItem(item)
                                }} aria-label={`Удалить фон: ${item.name}`}
                                        title={processingItem === item.id ? 'Удаляем фон…' : 'Удалить фон'}>{processingItem === item.id ?
                                    <span className="cutout-spinner"/> : <Eraser size={14}/>}</button>
                                <button onClick={e => {
                                    e.stopPropagation();
                                    openEditItem(item)
                                }} aria-label={`Редактировать: ${item.name}`} title="Редактировать"><Pencil size={14}/>
                                </button>
                                <button onClick={e => {
                                    e.stopPropagation();
                                    deleteItem(item)
                                }} aria-label={`Удалить: ${item.name}`} title="Удалить"><Trash2 size={14}/></button>
                            </div>
                        </div>
                        <div className="closet-item-info"><strong>{item.name}</strong><span><i
                            style={{background: item.tone}}/>{item.color}</span></div>
                    </article>)}{filtered.length === 0 &&
                        <div className="empty-results">Ничего не нашлось. Попробуй другой фильтр.</div>}</div>
                    {filtered.length > 4 && <button className="view-closet" onClick={() => {
                        if (!showAllItems) {
                            setCategory('Все вещи');
                            setColor('Все')
                        }
                        setShowAllItems(value => !value)
                    }}>{showAllItems ? 'Свернуть гардероб' : 'Открыть весь гардероб'} <ArrowRight size={15}/></button>}
                </section>
            </div>
        </section>
        {editor && <div className="modal-backdrop" onClick={() => {
            setEditor(false);
            setEditingLook(null)
        }}>
            <div className="editor-modal" onClick={e => e.stopPropagation()}>
                <div className="editor-header">
                    <div>
                        <div
                            className="eyebrow quiet">{editingLook ? 'РЕДАКТИРОВАНИЕ ОБРАЗА' : 'СТУДИЯ ОБРАЗОВ · НОВЫЙ'}</div>
                        <h2>{editingLook ? 'Измени свой образ' : 'Собери свой образ'}</h2></div>
                    <button className="close-button" onClick={() => {
                        setEditor(false);
                        setEditingLook(null)
                    }}><X size={19}/></button>
                </div>
                <p className="editor-subtitle">Перетаскивай вещи: верх сверху, низ ниже, обувь в отдельный слот,
                    аксессуары справа.</p>
                <div className="editor-body">
                    <div className="editor-closet">
                        <div className="editor-filter"><strong>ТВОИ ВЕЩИ <span>{filtered.length}</span></strong>
                            <div>{categories.map(option => <button key={option}
                                                                   className={category === option ? 'selected' : ''}
                                                                   onClick={() => setCategory(option)}>{option === 'Все вещи' ? 'Все' : option}</button>)}</div>
                        </div>
                        <div className="editor-items">{filtered.map(item => <div draggable
                                                                                 onDragStart={e => e.dataTransfer.setData('text/plain', String(item.id))}
                                                                                 className="editor-item" key={item.id}
                                                                                 onClick={() => dropItem(item)}><img
                            crossOrigin="anonymous" loading="lazy" decoding="async" onLoad={applyImageBackdrop}
                            src={itemPhoto(item, 150)} alt=""/><span>{item.name}</span><small>{item.type}</small>
                        </div>)}</div>
                        <button className="editor-add-item" onClick={openAddItem}><Plus size={14}/>Добавить вещь
                        </button>
                    </div>
                    <div className="editor-canvas">
                        <div className="canvas-top">
                            <span>КОМПОЗИЦИЯ ОБРАЗА</span><span>{String(spaces.length).padStart(2, '0')} СЛОТА</span>
                        </div>
                        <div className="outfit-stage">
                            <div
                                className="accessory-column left-accessories">{spaces.filter(s => s.position === 'left').map((space, index) =>
                                <div key={`${space.id}-${index}`}/>)}</div>
                            <div className="outfit-center">
                                <div className="outfit-silhouette"><span>LOOK<br/>STUDIO</span><Shirt size={38}
                                                                                                      strokeWidth={1}/>
                                </div>
                                {spaces.filter(s => s.position === 'top' || s.position === 'bottom' || s.position === 'shoes').map((space, index) =>
                                    <div
                                        className={`drop-space center-slot ${dropped[space.id]?.length ? 'has-item' : ''}`}
                                        key={space.id} onDragOver={e => e.preventDefault()}
                                        onDrop={e => handleDrop(e, space)}>{dropped[space.id]?.length ? <><img
                                        className="dropped-img" src={itemPhoto(dropped[space.id][0], 150)} alt=""/>
                                        <div
                                            className="dropped-name">{dropped[space.id][0].name}<small>{space.name}</small>
                                        </div>
                                        <button className="remove-drop" onClick={() => setDropped(d => {
                                            const n = {...d};
                                            delete n[space.id];
                                            return n
                                        })}><X size={14}/></button>
                                    </> : <><span className="space-index">0{index + 1}</span>
                                        <div className="drop-plus"><Plus size={15}/></div>
                                        <div className="drop-copy">
                                            <strong>{space.name}</strong><span>{space.position === 'top' ? 'Пиджак, рубашка…' : space.position === 'shoes' ? 'Кеды, ботинки, сапоги…' : 'Брюки, юбка…'}</span>
                                        </div>
                                    </>}</div>)}</div>
                            <div
                                className="accessory-column right-accessories">{spaces.filter(s => s.position === 'right').map((space, index) =>
                                <div className={`drop-space side-slot ${dropped[space.id]?.length ? 'has-item' : ''}`}
                                     key={space.id} onDragOver={e => e.preventDefault()}
                                     onDrop={e => handleDrop(e, space)}>{dropped[space.id]?.length ? <><img
                                    className="dropped-img" src={itemPhoto(dropped[space.id][0], 150)} alt=""/>
                                    <div className="dropped-name">{dropped[space.id][0].name}<small>Аксессуар</small>
                                    </div>
                                    <button className="remove-drop" onClick={() => setDropped(d => {
                                        const n = {...d};
                                        delete n[space.id];
                                        return n
                                    })}><X size={14}/></button>
                                </> : <><span className="space-index">0{index + 4}</span>
                                    <div className="drop-plus"><Plus size={15}/></div>
                                    <div className="drop-copy">
                                        <strong>Аксессуар</strong><span>Сумка, очки, украшения…</span></div>
                                </>}</div>)}</div>
                        </div>
                        <button className="add-space" onClick={addSpace}><CirclePlus size={16}/>Добавить пространство
                            справа
                        </button>
                        <label className="form-label look-title-label">Название образа<input value={draftTitle}
                                                                                             onChange={e => setDraftTitle(e.target.value)}
                                                                                             placeholder="Например, тихое утро"/></label><label
                        className="form-label look-description-label">Описание<textarea rows="2"
                                                                                        value={draftDescription}
                                                                                        onChange={e => setDraftDescription(e.target.value)}
                                                                                        placeholder="Настроение, повод или заметка к образу"/></label>
                        <div className="canvas-bottom"><span><Sparkles
                            size={13}/>Погода сейчас: {weather ? `${weather.temp}°` : 'не определена'}</span>
                            <button onClick={saveLook}><Check
                                size={15}/>{editingLook ? 'Сохранить изменения' : 'Сохранить образ'}</button>
                        </div>
                    </div>
                </div>
            </div>
        </div>}
        {adding && <div className="modal-backdrop small-backdrop" onClick={() => {
            setAdding(false);
            setEditingItem(null)
        }}>
            <form className="add-modal" onSubmit={addItem} onClick={e => e.stopPropagation()}>
                <div className="add-modal-head">
                    <div>
                        <div className="eyebrow quiet">ПОПОЛНИТЬ КОЛЛЕКЦИЮ</div>
                        <h2>{editingItem ? 'Редактировать вещь' : 'Новая вещь'}</h2></div>
                    <button type="button" className="close-button" onClick={() => {
                        setAdding(false);
                        setEditingItem(null)
                    }}><X size={19}/></button>
                </div>
                <label className="form-label">Название вещи<input autoFocus placeholder="Например, любимый жакет"
                                                                  value={newName}
                                                                  onChange={e => setNewName(e.target.value)}/></label><label
                className="form-label">Категория<select value={newCategory}
                                                        onChange={e => setNewCategory(e.target.value)}>{categories.slice(1).map(c =>
                <option key={c}>{c}</option>)}</select></label><label
                className="photo-upload">{newPhoto || editingItem ?
                <img src={newPhoto || itemPhoto(editingItem, 180)} alt="Предпросмотр фото вещи"/> : <ImagePlus
                    size={22}/>}<span>{newPhoto ? 'Нажми, чтобы заменить фото' : 'Добавить фото вещи'}</span><input
                type="file" accept="image/*" onChange={e => readPhoto(e.target.files?.[0])}/></label><p
                className="photo-hint">Фон фото удаляется автоматически, обработка идёт в браузере.</p>{photoStatus &&
                <p className={`photo-status ${photoStatus.startsWith('Фон удалён') ? 'success' : ''}`}>{photoStatus}</p>}
                <button className="submit-item" type="submit"
                        disabled={photoStatus === 'Удаляем фон…'}>{photoStatus === 'Удаляем фон…' ? 'Обрабатываем фото…' : editingItem ? 'Сохранить изменения' : 'Добавить в гардероб'}
                    <ArrowRight size={16}/></button>
            </form>
        </div>}
        {selectedLook && <div className="modal-backdrop small-backdrop" onClick={() => setSelectedLook(null)}>
            <div className="look-detail-modal" onClick={e => e.stopPropagation()}>
                <button className="close-button detail-close" onClick={() => setSelectedLook(null)}><X size={19}/>
                </button>
                <div className="detail-composition"><OutfitCollage
                    pieces={selectedLook.items.map(id => items.find(item => item.id === id)).filter(Boolean)}/></div>
                <div className="detail-content">
                    <div className="eyebrow quiet">{selectedLook.season}</div>
                    <h2>{selectedLook.title}</h2><p>{selectedLook.description || selectedLook.note}</p>
                    <div className="detail-actions">
                        <button onClick={() => editLook(selectedLook)}><Pencil size={14}/>Редактировать</button>
                        <button className="delete-look" onClick={() => deleteLook(selectedLook)}><Trash2 size={14}/>Удалить
                            образ
                        </button>
                    </div>
                    <LookPieceSections
                        pieces={selectedLook.items.map(id => items.find(item => item.id === id)).filter(Boolean)}/>
                </div>
            </div>
        </div>}
        {saved && <div className="toast"><Check size={16}/>Образ добавлен в коллекцию</div>}
    </main>
}
